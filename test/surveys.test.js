const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const moment = require("moment");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { sequelize, models } = require("../database/models");
const auth = require("../src/helpers/auth");
const tenancy = require("../src/utils/tenancy");
const surveys = require("../src/helpers/surveys");
const { outbox } = require("../src/helpers/email");

let api;
let acme;
let other;
let design;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner (HR) and 4 staff; staff 0-2 are in Design
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const day = (n) => moment().add(n, "days").format("YYYY-MM-DD");

const S = "id title status anonymous responded response_count audience_count questions { id type label options required }";
const save = (input, id, token = owner()) => api.gql(`mutation ($id: ID, $i: SurveyInput!) { saveSurvey(id: $id, input: $i) { ${S} } }`, { id, i: input }, token);
const openIt = (id) => api.gql(`mutation ($id: ID!) { openSurvey(id: $id) { ${S} } }`, { id }, owner());
const respond = (id, answers, token) => api.gql(`mutation ($id: ID!, $a: [SurveyAnswerInput!]!) { respondToSurvey(id: $id, answers: $a) { id responded } }`, { id, a: answers }, token);
const results = (id, d) =>
  api.gql(
    `query ($id: ID!, $d: ID) { surveyResults(id: $id, department_id: $d) { response_count audience_count filtered_count departments { department { name } responses } questions { question { label } answered average score distribution { label count } texts { text by { id } } } } }`,
    { id, d },
    owner(),
  );

const QUESTIONS = [
  { type: "rating", label: "How happy are you at work?" },
  { type: "scale", label: "How likely are you to recommend working here?" },
  { type: "single_choice", label: "Best perk?", options: ["Lunch", "Remote days", "Training"] },
  { type: "multiple_choice", label: "What should we improve?", options: ["Tools", "Meetings", "Pay"], required: false },
  { type: "yes_no", label: "Do you have what you need?" },
  { type: "text", label: "Anything else?", required: false },
];

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 4 });
  other = await companyWithStaff(api, { name: "Other", staff: 1 });
  design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0), idOf(1), idOf(2)] }, owner()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

let pulse;

test("writing a survey: checked questions, drafts hidden, opening emails everyone", async () => {
  assert.match(err(await save({ title: "Pulse" }, null, as(0))), /permission/);
  assert.match(err(await save({ title: "Pulse", questions: [{ type: "single_choice", label: "Pick", options: ["A"] }] })), /two choices/);
  assert.match(err(await save({ title: "Pulse", questions: [{ type: "poll", label: "x" }] })), /question type/);
  assert.match(err(await save({ title: "Pulse", closes_on: day(-1) })), /today or a later/);
  const draft = ok(await save({ title: "Pulse", closes_on: day(10) })).saveSurvey;
  assert.match(err(await openIt(draft.id)), /at least one question/);
  pulse = ok(await save({ questions: QUESTIONS }, draft.id)).saveSurvey;
  assert.equal(pulse.questions.length, 6);
  assert.equal(pulse.anonymous, true);
  assert.equal(ok(await api.gql(`{ surveys { id } }`, {}, as(0))).surveys.length, 0);

  // Editing keeps question ids it's given
  const kept = pulse.questions.map((q) => ({ id: q.id, type: q.type, label: q.label, options: q.options, required: q.required }));
  pulse = ok(await save({ questions: kept }, draft.id)).saveSurvey;
  assert.deepEqual(pulse.questions.map((q) => q.id), kept.map((q) => q.id));

  const opened = ok(await openIt(pulse.id)).openSurvey;
  assert.deepEqual([opened.status, opened.audience_count], ["open", 5]);
  await waitForEmail(acme.staff[3].user.email, "surveyOpened");
  assert.match(err(await save({ questions: [] }, pulse.id)), /can't change once the survey is open/);
  assert.match(err(await save({ anonymous: false }, pulse.id)), /can't change/);
  assert.equal(ok(await api.gql(`{ surveys { id responded response_count } }`, {}, as(0))).surveys[0].response_count, null);
  assert.equal(ok(await api.gql(`{ surveys { id } }`, {}, other.owner.access_token)).surveys.length, 0);
});

test("answering: checked, once each, and anonymous answers don't carry names", async () => {
  const q = Object.fromEntries(pulse.questions.map((x) => [x.type, x.id]));
  const full = (n, s, choice, yes, text) => [
    { question_id: q.rating, number: n },
    { question_id: q.scale, number: s },
    { question_id: q.single_choice, choices: [choice] },
    { question_id: q.multiple_choice, choices: ["Tools", "Pay"] },
    { question_id: q.yes_no, choices: [yes] },
    ...(text ? [{ question_id: q.text, text }] : []),
  ];
  assert.match(err(await respond(pulse.id, [{ question_id: q.rating, number: 4 }], as(0))), /Question 2 needs an answer/);
  assert.match(err(await respond(pulse.id, full(6, 9, "Lunch", "Yes"), as(0))), /from 1 to 5/);
  assert.match(err(await respond(pulse.id, full(4, 9, "Gym", "Yes"), as(0))), /Choose one of/);
  ok(await respond(pulse.id, full(5, 10, "Lunch", "Yes", "Love it here"), as(0)));
  assert.match(err(await respond(pulse.id, full(5, 10, "Lunch", "Yes"), as(0))), /already answered/);
  ok(await respond(pulse.id, full(4, 9, "Remote days", "Yes"), as(1)));
  ok(await respond(pulse.id, full(2, 3, "Lunch", "No", "More training please"), as(2)));
  ok(await respond(pulse.id, full(3, 7, "Training", "Yes"), as(3)));
  assert.equal(ok(await api.gql(`{ surveys { responded } }`, {}, as(0))).surveys[0].responded, true);

  const r = ok(await results(pulse.id)).surveyResults;
  assert.deepEqual([r.response_count, r.audience_count], [4, 5]);
  const [rating, scale, single, multi, yesNo, text] = r.questions;
  assert.equal(rating.average, 3.5);
  assert.equal(scale.score, 25); // 2 promoters, 1 detractor of 4
  assert.deepEqual(single.distribution.map((d) => d.count), [2, 1, 1]);
  assert.deepEqual(multi.distribution.map((d) => d.count), [4, 0, 4]);
  assert.deepEqual(yesNo.distribution, [{ label: "Yes", count: 3 }, { label: "No", count: 1 }]);
  assert.equal(text.texts.length, 2);
  assert.ok(text.texts.every((t) => t.by === null));
  // Nothing in the stored answers points to anyone
  const companyId = Number((await api.gql(`{ company { id } }`, {}, owner())).data.company.id);
  const rows = await tenancy.runAs({ companyId }, () => models.SurveyResponse.findAll({ where: { survey_id: pulse.id } }));
  assert.equal(rows.length, 4);
  assert.ok(rows.every((x) => x.user_id === null));

  // Design has 3 answers: shown; a filter for a smaller group isn't
  assert.deepEqual(r.departments.map((d) => [d.department.name, d.responses]), [["Design", 3]]);
  assert.equal(ok(await results(pulse.id, design.id)).surveyResults.filtered_count, 3);
  const tiny = ok(await api.gql(`mutation { createDepartment(name: "Tiny") { id } }`, {}, owner())).createDepartment;
  assert.match(err(await results(pulse.id, tiny.id)), /Fewer than 3/);
  assert.match(err(await api.gql(`query ($id: ID!) { surveyResults(id: $id) { response_count } }`, { id: pulse.id }, as(0))), /permission/);
});

test("named surveys keep names; departments only; closing stops answers", async () => {
  const s = ok(
    await save({ title: "Design tools", anonymous: false, audience: "departments", department_ids: [design.id], questions: [{ type: "text", label: "Which tool do you want?" }] }),
  ).saveSurvey;
  ok(await openIt(s.id));
  assert.equal(ok(await api.gql(`{ surveys { title } }`, {}, as(3))).surveys.some((x) => x.title === "Design tools"), false);
  assert.match(err(await respond(s.id, [{ question_id: s.questions[0].id, text: "Figma" }], as(3))), /not found/);
  ok(await respond(s.id, [{ question_id: s.questions[0].id, text: "Figma" }], as(0)));
  const r = ok(await results(s.id)).surveyResults;
  assert.equal(r.questions[0].texts[0].by.id, idOf(0));
  ok(await api.gql(`mutation ($id: ID!) { closeSurvey(id: $id) { status } }`, { id: s.id }, owner()));
  assert.match(err(await respond(s.id, [{ question_id: s.questions[0].id, text: "Sketch" }], as(1))), /has closed/);
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { deleteSurvey(id: $id) }`, { id: s.id }, owner())).deleteSurvey, true);
});

test("daily: reminds whoever hasn't answered 2 days before, then closes it", async () => {
  const s = ok(await save({ title: "Quick check", closes_on: day(2), questions: [{ type: "yes_no", label: "All good?" }] })).saveSurvey;
  ok(await openIt(s.id));
  ok(await respond(s.id, [{ question_id: s.questions[0].id, choices: ["Yes"] }], as(0)));
  const companyId = (await api.gql(`{ company { id } }`, {}, owner())).data.company.id;
  const before = outbox.filter((m) => m.key === "surveyReminder").length;
  const first = await surveys.runDaily(Number(companyId), day(0));
  assert.equal(first.reminded, 4); // owner + 3 staff who haven't answered
  await waitForEmail(acme.staff[1].user.email, "surveyReminder");
  assert.ok(!outbox.slice(before).some((m) => m.key === "surveyReminder" && m.to === acme.staff[0].user.email));
  assert.equal((await surveys.runDaily(Number(companyId), day(1))).reminded, 0);
  assert.equal((await surveys.runDaily(Number(companyId), day(3))).closed, 1); // not the pulse: it closes in 10 days
});

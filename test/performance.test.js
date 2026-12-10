const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const moment = require("moment");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");
const performance = require("../src/helpers/performance");

let api;
let acme;
let agreement;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const settle = () => new Promise((r) => setTimeout(r, 200));
const mailsTo = (to, key) => outbox.filter((m) => m.to === to && m.key === key);

// Acme: the owner (HR), Kofi (leads Design), Efua (in Design) and Yaw
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const emailOf = (i) => acme.staff[i].user.email;
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);
const YEAR = 2026;

const A = `id status stage my_role period_year role change_request score band total_weight progress manager { id } employee { id }
  employee_initial_comments manager_initial_comments manager_comments development_areas values { rating company_value { name } }
  objectives { id title weight progress employee_initial_rating manager_initial_rating employee_final_rating manager_final_rating }`;
const open = (id, token) => api.gql(`query ($id: ID!) { performanceAgreement(id: $id) { ${A} } }`, { id }, token);
const rate = (id, stage, rating, token) =>
  api.gql(`mutation ($id: ID!, $s: String!, $r: Int) { rateObjective(id: $id, stage: $s, rating: $r) { id } }`, { id, s: stage, r: rating }, token);
const submit = (id, stage, input, token) =>
  api.gql(`mutation ($id: ID!, $s: String!, $i: PerformanceReviewInput) { submitPerformanceReview(id: $id, stage: $s, input: $i) { ${A} } }`, { id, s: stage, i: input }, token);

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  const design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0), idOf(1)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("settings: a five-point scale to start; only HR changes it, and the overall ratings can't overlap", async () => {
  const s = ok(await api.gql(`{ performanceSettings { ratings { value label } bands { label min max } mid_year_by } }`, {}, as(1))).performanceSettings;
  assert.equal(s.ratings.length, 5);
  assert.equal(s.mid_year_by, "07-15");
  const save = (input, token = owner()) => api.gql(`mutation ($i: PerformanceSettingsInput!) { updatePerformanceSettings(input: $i) { bands { label } year_end_by } }`, { i: input }, token);
  assert.match(err(await save({ year_end_by: "12-01" }, as(1))), /permission/);
  assert.match(err(await save({ bands: [{ label: "Low", min: 0, max: 3 }, { label: "High", min: 2.5, max: 5 }] })), /overlaps/);
  assert.match(err(await save({ bands: [{ label: "Huge", min: 0, max: 9 }] })), /0 to 5/);
  assert.match(err(await save({ year_end_by: "13-40" })), /month and day/);
  assert.equal(ok(await save({ year_end_by: "12-01" })).updatePerformanceSettings.year_end_by, "12-01");

  const values = ok(await api.gql(`mutation { saveCompanyValues(values: [{ name: "Integrity" }, { name: "Teamwork", description: "Together" }]) { id name } }`, {}, owner())).saveCompanyValues;
  assert.deepEqual(values.map((v) => v.name), ["Integrity", "Teamwork"]);
  assert.match(err(await api.gql(`mutation { saveCompanyValues(values: [{ name: "A" }, { name: "a" }]) { id } }`, {}, owner())), /own name/);
});

test("a manager writes an agreement for their report; the person sends it back, then agrees", async () => {
  const create = (input, token) =>
    api.gql(`mutation ($i: CreatePerformanceAgreementInput!) { createPerformanceAgreement(input: $i) { ${A} } }`, { i: input }, token);
  // Kofi leads Design: Efua reports to him, Yaw doesn't
  assert.match(err(await create({ employee_id: idOf(2), period_year: YEAR }, as(0))), /report to you/);
  assert.match(err(await create({ employee_id: idOf(0), period_year: YEAR }, as(1))), /report to you/);
  agreement = ok(
    await create({ employee_id: idOf(1), period_year: YEAR, objectives: [{ title: "Ship the design system", weight: 60 }, { title: "Mentor a junior", weight: 30 }] }, as(0)),
  ).createPerformanceAgreement;
  assert.equal(agreement.manager.id, idOf(0));
  assert.equal(agreement.status, "draft");
  assert.match(err(await create({ employee_id: idOf(1), period_year: YEAR }, owner())), /already has an agreement/);

  // Efua can't see a draft; it can't be sent until the weights make 100
  assert.match(err(await open(agreement.id, as(1))), /isn't yours/);
  assert.equal(ok(await api.gql(`query { myPerformanceAgreement(year: ${YEAR}) { id } }`, {}, as(1))).myPerformanceAgreement, null);
  const send = (token = as(0)) => api.gql(`mutation ($id: ID!) { sendPerformanceAgreement(id: $id) { status } }`, { id: agreement.id }, token);
  assert.match(err(await send()), /add up to 100% \(they're 90%\)/);
  const update = (objectives) =>
    api.gql(`mutation ($id: ID!, $i: UpdatePerformanceAgreementInput!) { updatePerformanceAgreement(id: $id, input: $i) { total_weight } }`, { id: agreement.id, i: { objectives } }, as(0));
  assert.equal(ok(await update([{ title: "Ship the design system", weight: 70 }, { title: "Mentor a junior", weight: 30 }])).updatePerformanceAgreement.total_weight, 100);
  assert.equal(ok(await send()).sendPerformanceAgreement.status, "sent");
  await settle();
  assert.equal(mailsTo(emailOf(1), "performanceAgreementSent").length, 1);

  // Only Efua answers; changes need a comment
  const respond = (accept, comments, token = as(1)) =>
    api.gql(`mutation ($id: ID!, $a: Boolean!, $c: String) { respondToPerformanceAgreement(id: $id, accept: $a, comments: $c) { status change_request } }`, { id: agreement.id, a: accept, c: comments }, token);
  assert.match(err(await respond(true, null, as(0))), /Only the person/);
  assert.match(err(await respond(false, "")), /what you'd like changed/);
  const back = ok(await respond(false, "Mentoring needs a clearer goal")).respondToPerformanceAgreement;
  assert.deepEqual([back.status, back.change_request], ["draft", "Mentoring needs a clearer goal"]);
  await settle();
  assert.equal(mailsTo(emailOf(0), "performanceAgreementChanges").length, 1);
  // Still visible to her while it's with Kofi
  assert.equal(ok(await open(agreement.id, as(1))).performanceAgreement.status, "draft");

  ok(await update([{ title: "Ship the design system", weight: 70 }, { title: "Mentor a junior to run a project", weight: 30 }]));
  ok(await send());
  assert.equal(ok(await respond(true)).respondToPerformanceAgreement.status, "active");
  assert.match(err(await update([{ title: "Sneaky", weight: 100 }])), /fixed/);
  agreement = ok(await open(agreement.id, as(1))).performanceAgreement;
  assert.equal(agreement.stage, "mid_year");
});

test("reviews: each side's ratings stay hidden until submitted; the year-end score sets the overall rating", async () => {
  const [design, mentor] = agreement.objectives;
  ok(await api.gql(`mutation ($id: ID!) { setObjectiveProgress(id: $id, progress: 50) { progress } }`, { id: design.id }, as(1)));
  assert.equal(ok(await open(agreement.id, as(0))).performanceAgreement.progress, 35);
  assert.match(err(await api.gql(`mutation ($id: ID!) { setObjectiveProgress(id: $id, progress: 120) { progress } }`, { id: design.id }, as(1))), /0 to 100/);

  // Year-end can't start before mid-year
  assert.match(err(await rate(design.id, "final", 4, as(1))), /opens once both mid-year/);
  assert.match(err(await rate(design.id, "initial", 9, as(1))), /on the scale/);
  ok(await rate(design.id, "initial", 4, as(1)));
  assert.match(err(await submit(agreement.id, "initial", {}, as(1))), /1 to go/);
  ok(await rate(mentor.id, "initial", 3, as(1)));
  // Kofi doesn't see Efua's ratings yet
  assert.equal(ok(await open(agreement.id, as(0))).performanceAgreement.objectives[0].employee_initial_rating, null);
  ok(await submit(agreement.id, "initial", { comments: "Good half" }, as(1)));
  const kofiView = ok(await open(agreement.id, as(0))).performanceAgreement;
  assert.equal(kofiView.objectives[0].employee_initial_rating, 4);
  assert.equal(kofiView.employee_initial_comments, "Good half");
  assert.match(err(await submit(agreement.id, "initial", {}, as(1))), /already submitted/);
  await settle();
  assert.equal(mailsTo(emailOf(0), "performanceReviewSubmitted").length, 1);

  ok(await rate(design.id, "initial", 3, as(0)));
  ok(await rate(mentor.id, "initial", 3, as(0)));
  // Efua doesn't see Kofi's until he submits
  assert.equal(ok(await open(agreement.id, as(1))).performanceAgreement.objectives[0].manager_initial_rating, null);
  ok(await submit(agreement.id, "initial", { comments: "On track" }, as(0)));
  const efuaView = ok(await open(agreement.id, as(1))).performanceAgreement;
  assert.deepEqual([efuaView.objectives[0].manager_initial_rating, efuaView.stage], [3, "year_end"]);

  // Year end
  for (const [o, r] of [[design, 5], [mentor, 4]]) ok(await rate(o.id, "final", r, as(1)));
  ok(await submit(agreement.id, "final", { comments: "Proud of it" }, as(1)));
  ok(await rate(design.id, "final", 4, as(0)));
  ok(await rate(mentor.id, "final", 3, as(0)));
  const values = ok(await api.gql(`{ companyValues { id name } }`, {}, as(0))).companyValues;
  assert.match(err(await submit(agreement.id, "final", { values: [{ company_value_id: values[0].id, rating: 4 }] }, as(0))), /Rate "Teamwork"/);
  const done = ok(
    await submit(
      agreement.id,
      "final",
      { comments: "Strong year", development_areas: "Presenting", values: values.map((v) => ({ company_value_id: v.id, rating: 4 })) },
      as(0),
    ),
  ).submitPerformanceReview;
  // (70 × 4 + 30 × 3) / 100 = 3.7: "Exceeds expectations"
  assert.deepEqual([done.status, done.score, done.band], ["completed", 3.7, "Exceeds expectations"]);
  const efuaDone = ok(await open(agreement.id, as(1))).performanceAgreement;
  assert.equal(efuaDone.development_areas, "Presenting");
  assert.equal(efuaDone.values.length, 2);
  await settle();
  assert.equal(mailsTo(emailOf(1), "performanceAgreementCompleted").length, 1);
});

test("HR reopens a review, sees everyone's agreements and the summary; others can't", async () => {
  const reopen = (stage, side, token = owner()) =>
    api.gql(`mutation ($id: ID!, $st: String!, $si: String!) { reopenPerformanceReview(id: $id, stage: $st, side: $si) { status score } }`, { id: agreement.id, st: stage, si: side }, token);
  assert.match(err(await reopen("final", "manager", as(0))), /Only HR/);
  assert.match(err(await reopen("initial", "manager")), /Reopen those first/);
  assert.deepEqual(ok(await reopen("final", "manager")).reopenPerformanceReview, { status: "active", score: null });
  ok(await submit(agreement.id, "final", { values: (await asAcme(() => models.CompanyValue.findAll())).map((v) => ({ company_value_id: String(v.id), rating: 5 })) }, as(0)));

  const roster = ok(await api.gql(`query { performanceRoster(year: ${YEAR}, scope: "all") { user { id } agreement { id status } } }`, {}, owner())).performanceRoster;
  assert.equal(roster.find((r) => r.user.id === idOf(1)).agreement.status, "completed");
  assert.equal(roster.find((r) => r.user.id === idOf(2)).agreement, null);
  const team = ok(await api.gql(`query { performanceRoster(year: ${YEAR}) { user { id } } }`, {}, as(0))).performanceRoster;
  assert.deepEqual(team.map((r) => r.user.id), [idOf(1)]);
  assert.match(err(await api.gql(`query { performanceRoster(year: ${YEAR}, scope: "all") { user { id } } }`, {}, as(0))), /permission/);

  const summary = ok(
    await api.gql(`query { performanceSummary(year: ${YEAR}) { people without_agreement completed average_score bands { label count } departments { name average_score } top { user { id } } } }`, {}, owner()),
  ).performanceSummary;
  assert.equal(summary.completed, 1);
  assert.equal(summary.average_score, 3.7);
  assert.equal(summary.bands.find((b) => b.label === "Exceeds expectations").count, 1);
  assert.deepEqual(summary.departments.map((d) => d.name), ["Design"]);
  assert.match(err(await api.gql(`query { performanceSummary(year: ${YEAR}) { people } }`, {}, as(0))), /permission/);
});

test("an improvement plan: written, sent, accepted, reviewed to its outcome", async () => {
  const P = `id status outcome progress my_role goals { id goal progress actual_result objective { title } } reviews { stage notes }`;
  const objective = agreement.objectives[1];
  const create = (input, token = as(0)) => api.gql(`mutation ($i: ImprovementPlanInput!) { createImprovementPlan(input: $i) { ${P} } }`, { i: input }, token);
  const base = { employee_id: idOf(1), reason: "Mentoring slipped", start_date: "2026-11-01", end_date: "2026-12-31" };
  assert.match(err(await create({ ...base, goals: [] })), /at least one goal/);
  assert.match(err(await create({ ...base, end_date: "2026-10-01", goals: [{ goal: "x" }] })), /after it starts/);
  assert.match(err(await create({ ...base, employee_id: idOf(2), goals: [{ goal: "x" }] })), /report to you/);
  const plan = ok(
    await create({ ...base, agreement_id: agreement.id, goals: [{ goal: "Run weekly mentoring sessions", objective_id: objective.id, expected_result: "8 sessions" }] }),
  ).createImprovementPlan;
  assert.equal(plan.goals[0].objective.title, objective.title);

  const get = (token) => api.gql(`query ($id: ID!) { improvementPlan(id: $id) { ${P} } }`, { id: plan.id }, token);
  assert.match(err(await get(as(1))), /isn't yours/);
  assert.match(err(await get(as(2))), /isn't yours/);
  ok(await api.gql(`mutation ($id: ID!) { sendImprovementPlan(id: $id) { status } }`, { id: plan.id }, as(0)));
  const review = (stage, extra = {}, token = as(0)) =>
    api.gql(`mutation ($id: ID!, $s: String!, $n: String!, $o: String) { addImprovementPlanReview(id: $id, stage: $s, notes: $n, outcome: $o) { ${P} } }`, { id: plan.id, s: stage, n: "Notes", ...extra }, token);
  assert.match(err(await review("initial")), /haven't accepted/);
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { acceptImprovementPlan(id: $id, comments: "I'll do it") { status } }`, { id: plan.id }, as(1))).acceptImprovementPlan.status, "active");
  await settle();
  assert.equal(mailsTo(emailOf(0), "improvementPlanAccepted").length, 1);

  ok(await api.gql(`mutation ($id: ID!) { reviewImprovementPlanGoal(id: $id, progress: 60, actual_result: "5 so far") { progress } }`, { id: plan.goals[0].id }, as(0)));
  assert.match(err(await api.gql(`mutation ($id: ID!) { reviewImprovementPlanGoal(id: $id, progress: 90) { progress } }`, { id: plan.goals[0].id }, as(1))), /manager or HR/);
  ok(await review("initial"));
  assert.match(err(await review("initial")), /already done/);
  assert.match(err(await review("final")), /outcome/);
  const finished = ok(await review("final", { o: "achieved" })).addImprovementPlanReview;
  assert.deepEqual([finished.status, finished.outcome, finished.progress], ["completed", "achieved", 60]);
  const mine = ok(await api.gql(`{ improvementPlans { id my_role } }`, {}, as(1))).improvementPlans;
  assert.deepEqual(mine, [{ id: plan.id, my_role: "employee" }]);
});

test("daily reminders: 14 days before a deadline and on it, to whoever still owes something", async () => {
  // Yaw's agreement (from HR, with Kofi as manager) is waiting for him to agree
  const a = ok(
    await api.gql(`mutation ($i: CreatePerformanceAgreementInput!) { createPerformanceAgreement(input: $i) { id } }`, {
      i: { employee_id: idOf(2), period_year: YEAR, manager_id: idOf(0), objectives: [{ title: "Close the books", weight: 100 }] },
    }, owner()),
  ).createPerformanceAgreement;
  ok(await api.gql(`mutation ($id: ID!) { sendPerformanceAgreement(id: $id) { id } }`, { id: a.id }, owner()));
  ok(await api.gql(`mutation ($i: PerformanceSettingsInput!) { updatePerformanceSettings(input: $i) { agreement_by } }`, { i: { agreement_by: "03-01" } }, owner()));
  const companyId = Number(acme.company.id);
  const before = mailsTo(emailOf(2), "performanceReminder").length;
  assert.equal((await performance.runDaily(companyId, `${YEAR}-02-10`)).reminded, 0);
  assert.equal((await performance.runDaily(companyId, `${YEAR}-02-15`)).reminded, 1);
  assert.equal((await performance.runDaily(companyId, `${YEAR}-03-01`)).reminded, 1);
  await settle();
  assert.equal(mailsTo(emailOf(2), "performanceReminder").length, before + 2);
  assert.equal(moment(`${YEAR}-03-01`).diff(moment(`${YEAR}-02-15`), "days"), 14);
});

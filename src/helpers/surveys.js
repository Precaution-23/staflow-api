const moment = require("moment");
const { Op } = require("sequelize");
const { models, sequelize } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const tenancy = require("../utils/tenancy");
const { departmentsAbove, withSubDepartments } = require("./documents");
const { sendQuietly, webUrl } = require("./email");
const { push } = require("./push");

const { Survey, SurveyQuestion, SurveyParticipant, SurveyResponse, Department, DepartmentMember, User, Company } = models;

// Surveys: HR (surveys.manage) writes a survey, opens it to everyone or
// chosen departments (and those under them), and closes it, by hand or on
// its closing day. People answer once. Anonymous surveys keep who answered
// (survey_participants) apart from the answers (survey_responses), and their
// results only break down by department when at least MIN_GROUP answered
// there, so nobody's answers can be singled out.

const TYPES = ["rating", "scale", "single_choice", "multiple_choice", "yes_no", "text"];
const AUDIENCES = ["everyone", "departments"];
const MIN_GROUP = 3;
const REMIND_BEFORE = 2;
const MAX_QUESTIONS = 50;

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const isDate = (v) => moment(v, "YYYY-MM-DD", true).isValid();
const manages = (ctx) => ctx.can("surveys.manage");
const url = (id) => webUrl(`/surveys/${id}`);
const todayIn = (company) => new Intl.DateTimeFormat("en-CA", { timeZone: company?.timezone || "Africa/Accra" }).format(new Date());
const dayText = (d) => moment(d, "YYYY-MM-DD").format("dddd D MMMM");

const reaches = (s, mine) => s.audience === "everyone" || (s.department_ids ?? []).some((d) => mine.includes(Number(d)));

const questionsOf = (surveyId) => SurveyQuestion.findAll({ where: { survey_id: surveyId }, order: [["position", "ASC"], ["id", "ASC"]] });

// ---------------------------------------------------------------------------
// Who sees what

async function list(ctx, { scope = "mine" }) {
  if (scope === "manage") {
    ctx.need("surveys.manage", "see every survey");
    return Survey.findAll({ order: [["status", "ASC"], ["updatedAt", "DESC"]] });
  }
  // Open ones that reach them, and closed ones they could have answered
  const mine = await departmentsAbove(ctx.user.id);
  const rows = await Survey.findAll({ where: { status: { [Op.in]: ["open", "closed"] } }, order: [["opened_at", "DESC"]] });
  return rows.filter((s) => reaches(s, mine));
}

async function find(ctx, id) {
  const s = await Survey.findByPk(id);
  if (!s) throw new Error("Survey not found");
  if (manages(ctx)) return s;
  if (s.status === "draft" || !reaches(s, await departmentsAbove(ctx.user.id))) throw new Error("Survey not found");
  return s;
}

const responded = async (surveyId, userId) => (await SurveyParticipant.count({ where: { survey_id: surveyId, user_id: userId } })) > 0;

// The active people it reaches
async function audienceOf(s) {
  if (s.audience === "everyone") return User.findAll({ where: { status: "active" } });
  const ids = await withSubDepartments(s.department_ids ?? []);
  if (!ids.length) return [];
  const members = await DepartmentMember.findAll({ where: { department_id: ids }, attributes: ["user_id"] });
  return User.findAll({ where: { id: [...new Set(members.map((m) => m.user_id))], status: "active" } });
}

// ---------------------------------------------------------------------------
// Writing one (HR)

function cleanQuestions(list) {
  if (!Array.isArray(list)) return null;
  if (list.length > MAX_QUESTIONS) throw fail("questions", `Keep it to ${MAX_QUESTIONS} questions`);
  return list.map((q, i) => {
    const at = `questions.${i}`;
    if (!TYPES.includes(q.type)) throw fail(`${at}.type`, "Choose a question type");
    if (blank(q.label)) throw fail(`${at}.label`, `Question ${i + 1} needs a question`);
    const label = `${q.label}`.trim().substring(0, 500);
    let options = [];
    if (q.type === "single_choice" || q.type === "multiple_choice") {
      options = [...new Set((q.options ?? []).map((o) => `${o}`.trim()).filter(Boolean))];
      if (options.length < 2) throw fail(`${at}.options`, `Question ${i + 1} needs at least two choices`);
      if (options.length > 20) throw fail(`${at}.options`, `Question ${i + 1}: keep it to 20 choices`);
    }
    return { id: q.id ? Number(q.id) : null, type: q.type, label, options, required: q.required !== false, position: i };
  });
}

async function cleanSurvey(input, existing) {
  const v = {};
  const errors = [];
  if (input.title !== undefined || !existing) {
    if (blank(input.title)) errors.push({ field: "title", message: "Give it a title" });
    else v.title = `${input.title}`.trim().substring(0, 200);
  }
  if (input.description !== undefined) v.description = blank(input.description) ? null : `${input.description}`.trim().substring(0, 5000);
  if (input.anonymous !== undefined && input.anonymous !== null) v.anonymous = !!input.anonymous;
  if (input.closes_on !== undefined) {
    if (blank(input.closes_on)) v.closes_on = null;
    else if (!isDate(input.closes_on)) errors.push({ field: "closes_on", message: "Use a date like 2026-12-31" });
    else if (input.closes_on < moment().format("YYYY-MM-DD")) errors.push({ field: "closes_on", message: "Choose today or a later day" });
    else v.closes_on = input.closes_on;
  }
  const audience = input.audience ?? existing?.audience ?? "everyone";
  if (!AUDIENCES.includes(audience)) errors.push({ field: "audience", message: "Choose who it's for" });
  else v.audience = audience;
  if (audience === "departments") {
    const ids = [...new Set((input.department_ids ?? existing?.department_ids ?? []).map(Number))];
    const found = ids.length ? await Department.count({ where: { id: ids } }) : 0;
    if (!ids.length) errors.push({ field: "department_ids", message: "Choose at least one department" });
    else if (found !== ids.length) errors.push({ field: "department_ids", message: "One of these departments doesn't exist" });
    else v.department_ids = ids;
  } else v.department_ids = [];
  if (errors.length) throw new RequestError(errors);
  return v;
}

async function save(ctx, id, input) {
  ctx.need("surveys.manage", "write surveys");
  const existing = id ? await Survey.findByPk(id) : null;
  if (id && !existing) throw new Error("Survey not found");
  const values = await cleanSurvey(input, existing);
  const questions = cleanQuestions(input.questions);
  if (existing && existing.status !== "draft") {
    // Once open, who it's for, anonymity and questions are fixed
    if (questions) throw fail("questions", "The questions can't change once the survey is open");
    if (input.anonymous !== undefined && input.anonymous !== null && !!input.anonymous !== existing.anonymous) throw fail("anonymous", "This can't change once the survey is open");
    delete values.audience;
    delete values.department_ids;
    delete values.anonymous;
    if (existing.status === "closed") delete values.closes_on;
  }
  return sequelize.transaction(async () => {
    const s = existing ? await existing.update(values) : await Survey.create({ ...values, created_by: ctx.user.id });
    if (questions) {
      const keep = questions.filter((q) => q.id).map((q) => q.id);
      await SurveyQuestion.destroy({ where: { survey_id: s.id, ...(keep.length ? { id: { [Op.notIn]: keep } } : {}) } });
      for (const q of questions) {
        const row = q.id ? await SurveyQuestion.findOne({ where: { id: q.id, survey_id: s.id } }) : null;
        const { id: _, ...fields } = q;
        if (row) await row.update(fields);
        else await SurveyQuestion.create({ ...fields, survey_id: s.id });
      }
    }
    return s;
  });
}

// Opens it and emails everyone it reaches
async function open(ctx, id) {
  ctx.need("surveys.manage", "open surveys");
  const s = await Survey.findByPk(id);
  if (!s) throw new Error("Survey not found");
  if (s.status !== "draft") throw fail("status", "This survey has already been opened");
  if (!(await SurveyQuestion.count({ where: { survey_id: s.id } }))) throw fail("questions", "Add at least one question first");
  if (s.closes_on && s.closes_on < todayIn(ctx.company)) throw fail("closes_on", "The closing day has passed. Choose a later one");
  await s.update({ status: "open", opened_at: new Date() });
  const people = await audienceOf(s);
  push(people.map((u) => u.id), "surveys", {
    title: "New survey",
    body: `There's a survey for you to answer${s.closes_on ? ` by ${dayText(s.closes_on)}` : ""}`,
    url: `/surveys/${s.id}`,
  });
  for (const u of people) {
    sendQuietly(ctx.company, u.email, "surveyOpened", {
      first_name: u.first_name,
      title: s.title,
      anonymous: s.anonymous ? "Your answers are anonymous: nobody, HR included, can see what you said." : "Your name is kept with your answers.",
      closes: s.closes_on ? `It closes on ${dayText(s.closes_on)}.` : "",
      button: { label: "Take the survey", url: url(s.id) },
    });
  }
  return s;
}

async function close(ctx, id) {
  ctx.need("surveys.manage", "close surveys");
  const s = await Survey.findByPk(id);
  if (!s) throw new Error("Survey not found");
  if (s.status !== "open") throw fail("status", "Only an open survey can be closed");
  return s.update({ status: "closed", closed_at: new Date() });
}

async function remove(ctx, id) {
  ctx.need("surveys.manage", "delete surveys");
  const s = await Survey.findByPk(id);
  if (!s) throw new Error("Survey not found");
  await sequelize.transaction(async () => {
    for (const M of [SurveyResponse, SurveyParticipant, SurveyQuestion]) await M.destroy({ where: { survey_id: s.id } });
    await s.destroy();
  });
  return true;
}

// ---------------------------------------------------------------------------
// Answering

// One answer, checked against its question. Returns the value to keep, or
// undefined when it was left out.
function cleanAnswer(q, a, i) {
  const at = `answers.${q.id}`;
  const missing = () => (q.required ? fail(at, `Question ${i + 1} needs an answer`) : null);
  if (!a) {
    const e = missing();
    if (e) throw e;
    return undefined;
  }
  switch (q.type) {
    case "rating":
    case "scale": {
      const [min, max] = q.type === "rating" ? [1, 5] : [0, 10];
      if (a.number === null || a.number === undefined) {
        const e = missing();
        if (e) throw e;
        return undefined;
      }
      if (!Number.isInteger(a.number) || a.number < min || a.number > max) throw fail(at, `Choose from ${min} to ${max}`);
      return a.number;
    }
    case "yes_no":
    case "single_choice": {
      const choices = q.type === "yes_no" ? ["Yes", "No"] : q.options;
      const c = a.choices?.[0];
      if (blank(c)) {
        const e = missing();
        if (e) throw e;
        return undefined;
      }
      if (!choices.includes(c)) throw fail(at, "Choose one of the answers");
      return c;
    }
    case "multiple_choice": {
      const picked = [...new Set(a.choices ?? [])];
      if (!picked.length) {
        const e = missing();
        if (e) throw e;
        return undefined;
      }
      if (picked.some((c) => !q.options.includes(c))) throw fail(at, "Choose from the answers given");
      return picked;
    }
    default: {
      if (blank(a.text)) {
        const e = missing();
        if (e) throw e;
        return undefined;
      }
      return `${a.text}`.trim().substring(0, 5000);
    }
  }
}

async function respond(ctx, id, answers) {
  const s = await find(ctx, id);
  if (s.status !== "open") throw fail("status", s.status === "closed" ? "This survey has closed" : "This survey isn't open yet");
  if (!(await audienceOf(s)).some((u) => u.id === ctx.user.id)) throw new Error("This survey isn't for you");
  if (await responded(s.id, ctx.user.id)) throw fail("status", "You've already answered this survey");
  const byQuestion = new Map((answers ?? []).map((a) => [Number(a.question_id), a]));
  const questions = await questionsOf(s.id);
  const kept = {};
  questions.forEach((q, i) => {
    const v = cleanAnswer(q, byQuestion.get(q.id), i);
    if (v !== undefined) kept[q.id] = v;
  });
  const membership = await DepartmentMember.findOne({ where: { user_id: ctx.user.id }, order: [["is_primary", "DESC"], ["createdAt", "ASC"]] });
  await sequelize.transaction(async () => {
    await SurveyParticipant.create({ survey_id: s.id, user_id: ctx.user.id });
    await SurveyResponse.create({
      survey_id: s.id,
      user_id: s.anonymous ? null : ctx.user.id,
      department_id: membership?.department_id ?? null,
      answers: kept,
    });
  });
  return s;
}

// ---------------------------------------------------------------------------
// Results (HR)

const count = (values, labels) => labels.map((label) => ({ label: `${label}`, count: values.filter((v) => `${v}` === `${label}`).length }));

function questionResult(q, responses, anonymous) {
  const given = responses.filter((r) => r.answers[q.id] !== undefined && r.answers[q.id] !== null);
  const values = given.map((r) => r.answers[q.id]);
  const out = { question: q, answered: given.length, average: null, score: null, distribution: [], texts: [] };
  if (q.type === "rating" || q.type === "scale") {
    const [min, max] = q.type === "rating" ? [1, 5] : [0, 10];
    out.distribution = count(values, Array.from({ length: max - min + 1 }, (_, i) => min + i));
    out.average = values.length ? Math.round((values.reduce((n, v) => n + v, 0) / values.length) * 100) / 100 : null;
    if (q.type === "scale" && values.length) {
      // eNPS: promoters (9-10) less detractors (0-6), as % of answers
      const promoters = values.filter((v) => v >= 9).length;
      const detractors = values.filter((v) => v <= 6).length;
      out.score = Math.round(((promoters - detractors) / values.length) * 100);
    }
  } else if (q.type === "yes_no") out.distribution = count(values, ["Yes", "No"]);
  else if (q.type === "single_choice") out.distribution = count(values, q.options);
  else if (q.type === "multiple_choice") out.distribution = q.options.map((o) => ({ label: o, count: values.filter((v) => v.includes(o)).length }));
  else {
    // Anonymous text answers come in no particular order
    const texts = given.map((r) => ({ text: r.answers[q.id], user_id: anonymous ? null : r.user_id, at: r.createdAt }));
    out.texts = anonymous ? texts.sort(() => Math.random() - 0.5) : texts.sort((a, b) => b.at - a.at);
  }
  return out;
}

async function results(ctx, id, departmentId) {
  ctx.need("surveys.manage", "see survey results");
  const s = await Survey.findByPk(id);
  if (!s) throw new Error("Survey not found");
  const [questions, all, audience] = await Promise.all([questionsOf(s.id), SurveyResponse.findAll({ where: { survey_id: s.id } }), audienceOf(s)]);

  // Departments to break down by: for anonymous ones, only those with enough answers
  const byDept = new Map();
  for (const r of all) if (r.department_id) byDept.set(r.department_id, (byDept.get(r.department_id) ?? 0) + 1);
  const deptRows = byDept.size ? await Department.findAll({ where: { id: [...byDept.keys()] }, order: [["name", "ASC"]] }) : [];
  const departments = deptRows.map((d) => ({ department: d, responses: byDept.get(d.id), shown: !s.anonymous || byDept.get(d.id) >= MIN_GROUP }));

  let responses = all;
  if (departmentId) {
    const ids = new Set(await withSubDepartments([departmentId]));
    responses = all.filter((r) => ids.has(r.department_id));
    if (s.anonymous && responses.length < MIN_GROUP) throw fail("department_id", `Fewer than ${MIN_GROUP} people answered there, so their answers stay hidden`);
  }
  return {
    survey: s,
    audience_count: audience.length,
    response_count: all.length,
    filtered_count: responses.length,
    departments: departments.filter((d) => d.shown),
    questions: questions.map((q) => questionResult(q, responses, s.anonymous)),
  };
}

// ---------------------------------------------------------------------------
// Daily: remind those who haven't answered 2 days before the closing day,
// and close surveys whose closing day has passed

async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await Company.findByPk(companyId);
    const open = await Survey.findAll({ where: { status: "open", closes_on: { [Op.ne]: null } } });
    let closed = 0;
    let reminded = 0;
    for (const s of open) {
      if (s.closes_on < today) {
        await s.update({ status: "closed", closed_at: new Date() });
        closed += 1;
        continue;
      }
      if (!s.reminded_at && moment(s.closes_on).subtract(REMIND_BEFORE, "days").format("YYYY-MM-DD") <= today) {
        const done = new Set((await SurveyParticipant.findAll({ where: { survey_id: s.id } })).map((p) => p.user_id));
        const waiting = (await audienceOf(s)).filter((x) => !done.has(x.id));
        await push(waiting.map((u) => u.id), "surveys", {
          title: "Survey closing soon",
          body: `You haven't answered yet. It closes ${s.closes_on === today ? "today" : `on ${dayText(s.closes_on)}`}`,
          url: `/surveys/${s.id}`,
        });
        for (const u of waiting) {
          reminded += 1;
          sendQuietly(company, u.email, "surveyReminder", {
            first_name: u.first_name,
            title: s.title,
            closes: s.closes_on === today ? "today" : `on ${dayText(s.closes_on)}`,
            button: { label: "Take the survey", url: url(s.id) },
          });
        }
        await s.update({ reminded_at: new Date() });
      }
    }
    return { closed, reminded };
  });
}

module.exports = {
  TYPES,
  MIN_GROUP,
  manages,
  list,
  find,
  responded,
  audienceOf,
  questionsOf,
  save,
  open,
  close,
  remove,
  respond,
  results,
  runDaily,
};

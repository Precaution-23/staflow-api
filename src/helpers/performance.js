const moment = require("moment");
const { Op } = require("sequelize");
const { models, sequelize } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const tenancy = require("../utils/tenancy");
const { asPage } = require("./peoplePage");
const { managerOf, reportsOf } = require("./orgChart");
const { sendQuietly, webUrl } = require("./email");

const {
  PerformanceSetting,
  CompanyValue,
  PerformanceAgreement,
  PerformanceObjective,
  PerformanceAgreementValue,
  ImprovementPlan,
  ImprovementPlanGoal,
  ImprovementPlanReview,
  User,
  EmployeeProfile,
  Company,
} = models;

// Performance: built like yep-api's EPM. See the performance migration for
// the tables.
//
// Each person has one performance agreement a year with their manager (the
// lead of their department, unless HR chooses someone). The manager (or HR,
// performance.manage) writes the objectives, with weights adding up to 100,
// and sends it. The person agrees, or asks for changes (back to draft).
// Once agreed, both update progress, and there are two reviews: mid-year
// ("initial" in yep) and year-end ("final"). In each, the person and the
// manager rate every objective on the company's scale and submit. Each sees
// the other's ratings only once they're submitted. At year end the manager
// also rates the company's values and notes development areas and
// training. When both year-end reviews are in, the agreement is complete:
// its score is the weighted average of the manager's year-end ratings, and
// its band the overall rating that score falls in.
//
// Improvement plans (PIPs): a manager or HR writes goals with support and
// expected results, sends the plan, and the person accepts it. The manager
// checks in (initial, mid and final reviews), updating each goal's progress
// and result; the final review records the outcome and completes the plan.

const STAGES = ["initial", "final"];
const PLAN_STAGES = ["initial", "mid", "final"];
const OUTCOMES = ["achieved", "not_achieved", "extended"];
const MAX_OBJECTIVES = 30;
const MAX_GOALS = 20;
const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const text = (v, max = 10000) => (blank(v) ? null : `${v}`.trim().substring(0, max));
const todayIn = (company) => new Intl.DateTimeFormat("en-CA", { timeZone: company?.timezone || "Africa/Accra" }).format(new Date());
const dayText = (d) => moment(d, "YYYY-MM-DD").format("ddd D MMM YYYY");
const stageName = (stage) => (stage === "initial" ? "mid-year" : "year-end");
const agreementUrl = (id) => webUrl(`/performance/agreements/${id}`);
const planUrl = (id) => webUrl(`/performance/plans/${id}`);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const settings = () => PerformanceSetting.current();

// "MM-DD", or empty
function checkDeadline(v, field) {
  if (blank(v)) return null;
  if (!moment(`2024-${v}`, "YYYY-MM-DD", true).isValid()) throw fail(field, "Choose a month and day");
  return v;
}

/**
 * Saves the scale, bands and deadlines. ratings: [{ value, label }] with
 * whole values from 1 up, labels unique. bands: [{ label, min, max }] that
 * don't overlap, inside the scale.
 */
async function saveSettings(ctx, input) {
  const s = await settings();
  const changes = {};
  if (input.ratings !== undefined && input.ratings !== null) {
    const ratings = input.ratings.map((r, i) => ({ value: i + 1, label: text(r.label, 60) }));
    if (ratings.length < 2 || ratings.length > 10) throw fail("ratings", "Use between 2 and 10 ratings");
    ratings.forEach((r, i) => {
      if (!r.label) throw fail(`ratings.${i}.label`, "Give this rating a name");
    });
    if (new Set(ratings.map((r) => r.label.toLowerCase())).size !== ratings.length) throw fail("ratings", "Each rating needs its own name");
    changes.ratings = ratings;
  }
  const top = (changes.ratings ?? s.ratings).length;
  if (input.bands !== undefined && input.bands !== null) {
    const bands = input.bands.map((b) => ({ label: text(b.label, 60), min: Number(b.min), max: Number(b.max) })).sort((a, b) => a.min - b.min);
    if (!bands.length) throw fail("bands", "Add at least one overall rating");
    bands.forEach((b, i) => {
      if (!b.label) throw fail(`bands.${i}.label`, "Give this overall rating a name");
      if (!Number.isFinite(b.min) || !Number.isFinite(b.max) || b.min > b.max) throw fail(`bands.${i}.min`, `"${b.label}": the lowest score must be below the highest`);
      if (b.min < 0 || b.max > top) throw fail(`bands.${i}.max`, `"${b.label}": scores run from 0 to ${top}`);
      if (i && b.min <= bands[i - 1].max) throw fail(`bands.${i}.min`, `"${b.label}" overlaps "${bands[i - 1].label}"`);
    });
    changes.bands = bands;
  }
  for (const f of ["agreement_by", "mid_year_by", "year_end_by"]) if (input[f] !== undefined) changes[f] = checkDeadline(input[f], f);
  await s.update({ ...changes, updated_by: ctx.user.id });
  return s;
}

// The overall rating a score falls in: the highest band starting at or below it
const bandOf = (bands, score) => [...bands].sort((a, b) => a.min - b.min).filter((b) => score >= b.min).pop()?.label ?? null;

// A deadline "MM-DD" in a year, as YYYY-MM-DD
const deadlineIn = (year, mmdd) => (mmdd ? `${year}-${mmdd}` : null);

// 👉 Company values

async function saveValues(input) {
  const rows = (input ?? []).map((v, i) => ({ id: v.id ? Number(v.id) : null, name: text(v.name, 100), description: text(v.description, 500), position: i }));
  rows.forEach((v, i) => {
    if (!v.name) throw fail(`values.${i}.name`, "Give this value a name");
  });
  if (new Set(rows.map((v) => v.name.toLowerCase())).size !== rows.length) throw fail("values", "Each value needs its own name");
  return sequelize.transaction(async () => {
    const existing = await CompanyValue.findAll();
    const keep = new Set(rows.filter((r) => r.id).map((r) => r.id));
    for (const e of existing) if (!keep.has(e.id)) await e.destroy();
    for (const r of rows) {
      const found = r.id ? existing.find((e) => e.id === r.id) : null;
      if (found) await found.update({ name: r.name, description: r.description, position: r.position });
      else await CompanyValue.create({ name: r.name, description: r.description, position: r.position });
    }
    return CompanyValue.findAll({ order: [["position", "ASC"]] });
  });
}

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

const manages = (ctx) => ctx.can("performance.manage");

// "employee" | "manager" | "hr" | null: how the caller relates to an agreement or plan
function roleIn(ctx, item) {
  const me = Number(ctx.user.id);
  if (Number(item.employee_id) === me) return "employee";
  if (Number(item.manager_id) === me) return "manager";
  if (manages(ctx)) return "hr";
  return null;
}

// The agreement, if the caller may see it
async function agreementFor(ctx, id) {
  const a = await PerformanceAgreement.findByPk(id);
  const role = a && roleIn(ctx, a);
  // The person sees it once it's been sent to them
  if (!a || !role || (role === "employee" && a.status === "draft" && !a.change_request)) throw new Error("This agreement doesn't exist, or isn't yours to see");
  return a;
}

// Writing and sending objectives: the manager or HR
function needWriter(ctx, a, doing) {
  const role = roleIn(ctx, a);
  if (role !== "manager" && role !== "hr") throw new Error(`Only their manager or HR can ${doing}`);
  return role;
}

// May the caller start agreements or plans for this person?
async function needLeads(ctx, employeeId, doing) {
  if (manages(ctx)) return;
  if ((await managerOf(employeeId)) !== Number(ctx.user.id)) throw new Error(`You can only ${doing} for people who report to you`);
}

async function checkPerson(id, field = "employee_id") {
  const user = blank(id) ? null : await User.findByPk(id);
  if (!user) throw fail(field, "Choose someone");
  if (user.status !== "active") throw fail(field, `${user.fullName()} isn't active in StaFlow`);
  return user;
}

// ---------------------------------------------------------------------------
// Agreements
// ---------------------------------------------------------------------------

function cleanObjectives(input) {
  const list = input ?? [];
  if (list.length > MAX_OBJECTIVES) throw fail("objectives", `At most ${MAX_OBJECTIVES} objectives`);
  return list.map((o, i) => {
    const title = text(o.title, 300);
    if (!title) throw fail(`objectives.${i}.title`, "Each objective needs a title");
    const weight = Number(o.weight);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 100) throw fail(`objectives.${i}.weight`, `"${title}": give it a weight from 1 to 100`);
    return { title, description: text(o.description, 3000), weight: Math.round(weight * 100) / 100, position: i };
  });
}

const weightOf = (objectives) => Math.round(objectives.reduce((sum, o) => sum + Number(o.weight), 0) * 100) / 100;

/**
 * Starts someone's agreement for a year, as a draft. input: employee_id,
 * period_year, manager_id (default: their manager, else the caller), role
 * (default: their job title), objectives.
 */
async function createAgreement(ctx, input) {
  const employee = await checkPerson(input.employee_id);
  if (employee.id === Number(ctx.user.id) && !ctx.isOwner) throw fail("employee_id", "Your manager or HR writes your agreement");
  await needLeads(ctx, employee.id, "write agreements");
  const year = Number(input.period_year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw fail("period_year", "Choose a year");
  if (await PerformanceAgreement.findOne({ where: { employee_id: employee.id, period_year: year } }))
    throw fail("employee_id", `${employee.fullName()} already has an agreement for ${year}`);

  let managerId = blank(input.manager_id) ? (await managerOf(employee.id)) ?? Number(ctx.user.id) : Number(input.manager_id);
  if (!manages(ctx)) managerId = Number(ctx.user.id);
  if (managerId === employee.id) throw fail("manager_id", "Someone else must be their manager");
  await checkPerson(managerId, "manager_id");

  const objectives = cleanObjectives(input.objectives);
  const profile = await EmployeeProfile.findOne({ where: { user_id: employee.id } });
  return sequelize.transaction(async () => {
    const a = await PerformanceAgreement.create({
      employee_id: employee.id,
      manager_id: managerId,
      period_year: year,
      role: text(input.role, 150) ?? profile?.job_title ?? null,
      created_by: ctx.user.id,
    });
    await PerformanceObjective.bulkCreate(objectives.map((o) => ({ ...o, agreement_id: a.id })));
    return a;
  });
}

/**
 * Changes a draft (or sent) agreement: role, manager (HR only), and the
 * whole list of objectives. A sent agreement goes back to draft.
 */
async function updateAgreement(ctx, a, input) {
  needWriter(ctx, a, "change the agreement");
  if (!["draft", "sent"].includes(a.status)) throw new Error("It's been agreed, so its objectives are fixed. HR can reopen a review if something's wrong");
  const changes = {};
  if (input.role !== undefined) changes.role = text(input.role, 150);
  if (input.manager_id !== undefined && !blank(input.manager_id) && Number(input.manager_id) !== a.manager_id) {
    if (!manages(ctx)) throw fail("manager_id", "Only HR can change who their manager is");
    if (Number(input.manager_id) === a.employee_id) throw fail("manager_id", "Someone else must be their manager");
    await checkPerson(input.manager_id, "manager_id");
    changes.manager_id = Number(input.manager_id);
  }
  const objectives = input.objectives ? cleanObjectives(input.objectives) : null;
  return sequelize.transaction(async () => {
    if (a.status === "sent") Object.assign(changes, { status: "draft", sent_at: null });
    await a.update(changes);
    if (objectives) {
      await PerformanceObjective.destroy({ where: { agreement_id: a.id } });
      await PerformanceObjective.bulkCreate(objectives.map((o) => ({ ...o, agreement_id: a.id })));
    }
    return a;
  });
}

const objectivesOf = (a) => PerformanceObjective.findAll({ where: { agreement_id: a.id }, order: [["position", "ASC"]] });

// Sends a draft to the person to agree
async function sendAgreement(ctx, a) {
  needWriter(ctx, a, "send the agreement");
  if (a.status !== "draft") throw new Error(a.status === "sent" ? "It's already waiting for them to agree" : "It's already been agreed");
  const objectives = await objectivesOf(a);
  if (!objectives.length) throw fail("objectives", "Add at least one objective");
  const total = weightOf(objectives);
  if (total !== 100) throw fail("objectives", `Objective weights must add up to 100% (they're ${total}%)`);
  await a.update({ status: "sent", sent_at: new Date(), change_request: null });
  const employee = await User.findByPk(a.employee_id);
  sendQuietly(ctx.company, employee.email, "performanceAgreementSent", {
    first_name: employee.first_name,
    sender: ctx.user.fullName(),
    year: a.period_year,
    count: objectives.length === 1 ? "1 objective" : `${objectives.length} objectives`,
    button: { label: "Read your agreement", url: agreementUrl(a.id) },
  });
  return a;
}

// The person agrees, or asks for changes (with a comment)
async function respondToAgreement(ctx, a, { accept, comments }) {
  if (roleIn(ctx, a) !== "employee") throw new Error("Only the person it's for can agree to it");
  if (a.status !== "sent") throw new Error(a.status === "draft" ? "Your manager is still writing it" : "You've already agreed to it");
  const manager = a.manager_id ? await User.findByPk(a.manager_id) : null;
  if (accept) {
    await a.update({ status: "active", agreed_at: new Date(), change_request: null });
  } else {
    const request = text(comments, 5000);
    if (!request) throw fail("comments", "Say what you'd like changed");
    await a.update({ status: "draft", sent_at: null, change_request: request });
  }
  if (manager)
    sendQuietly(ctx.company, manager.email, accept ? "performanceAgreementAgreed" : "performanceAgreementChanges", {
      first_name: manager.first_name,
      person: ctx.user.fullName(),
      year: a.period_year,
      comments: a.change_request ?? "",
      button: { label: "Open the agreement", url: agreementUrl(a.id) },
    });
  return a;
}

// Progress on an objective, 0 to 100, while the agreement is in force
async function setProgress(ctx, objective, progress) {
  const a = await agreementFor(ctx, objective.agreement_id);
  if (!["employee", "manager"].includes(roleIn(ctx, a))) throw new Error("Only the person and their manager update progress");
  if (a.status !== "active") throw new Error("Progress is updated once the agreement is agreed, until it's complete");
  const value = Math.round(Number(progress));
  if (!Number.isFinite(value) || value < 0 || value > 100) throw fail("progress", "Progress runs from 0 to 100");
  return objective.update({ progress: value });
}

const reviewAt = (side, stage) => `${side}_${stage}_review_at`;

// Can this side write its review for this stage now? Throws why not.
function checkReviewOpen(a, side, stage) {
  if (!STAGES.includes(stage)) throw new Error("stage must be initial or final");
  if (a.status === "completed") throw new Error("The agreement is complete");
  if (a.status !== "active") throw new Error("Reviews start once the agreement is agreed");
  if (a[reviewAt(side, stage)]) throw new Error(`You've already submitted your ${stageName(stage)} review`);
  if (stage === "final" && !(a.employee_initial_review_at && a.manager_initial_review_at))
    throw new Error("The year-end review opens once both mid-year reviews are in");
}

// Rates one objective (and comments) for a stage, before submitting
async function rateObjective(ctx, objective, { stage, rating, comments }) {
  const a = await agreementFor(ctx, objective.agreement_id);
  const side = roleIn(ctx, a);
  if (side !== "employee" && side !== "manager") throw new Error("Only the person and their manager rate objectives");
  checkReviewOpen(a, side, stage);
  const { ratings } = await settings();
  const changes = {};
  if (rating !== undefined) {
    if (rating !== null && !ratings.some((r) => r.value === Number(rating))) throw fail("rating", "Choose a rating on the scale");
    changes[`${side}_${stage}_rating`] = rating === null ? null : Number(rating);
  }
  if (comments !== undefined) changes[`${side}_${stage}_comments`] = text(comments, 5000);
  return objective.update(changes);
}

/**
 * Submits the caller's review for a stage, once every objective is rated.
 * input: comments; the manager's year-end review also takes
 * development_areas, training_recommendations and values [{
 * company_value_id, rating, comments }] (every company value rated).
 * Completes the agreement when both year-end reviews are in.
 */
async function submitReview(ctx, a, stage, input = {}) {
  const side = roleIn(ctx, a);
  if (side !== "employee" && side !== "manager") throw new Error("Only the person and their manager submit reviews");
  checkReviewOpen(a, side, stage);
  const objectives = await objectivesOf(a);
  const unrated = objectives.filter((o) => o[`${side}_${stage}_rating`] === null || o[`${side}_${stage}_rating`] === undefined);
  if (unrated.length) throw fail("objectives", `Rate every objective first (${unrated.length} to go)`);

  const { ratings, bands } = await settings();
  const changes = { [reviewAt(side, stage)]: new Date() };
  const comments = text(input.comments, 10000);
  if (stage === "initial") changes[`${side}_initial_comments`] = comments;
  else changes[`${side}_comments`] = comments;

  let values = [];
  if (side === "manager" && stage === "final") {
    changes.development_areas = text(input.development_areas, 10000);
    changes.training_recommendations = text(input.training_recommendations, 10000);
    const companyValues = await CompanyValue.findAll();
    const given = input.values ?? [];
    values = companyValues.map((cv) => {
      const v = given.find((x) => Number(x.company_value_id) === cv.id);
      if (!v || !ratings.some((r) => r.value === Number(v.rating))) throw fail("values", `Rate "${cv.name}"`);
      return { company_value_id: cv.id, rating: Number(v.rating), comments: text(v.comments, 5000) };
    });
  }

  await sequelize.transaction(async () => {
    if (values.length) {
      await PerformanceAgreementValue.destroy({ where: { agreement_id: a.id } });
      await PerformanceAgreementValue.bulkCreate(values.map((v) => ({ ...v, agreement_id: a.id })));
    }
    await a.update(changes);
    if (stage === "final" && a.employee_final_review_at && a.manager_final_review_at) {
      const total = weightOf(objectives);
      const score = Math.round((objectives.reduce((s, o) => s + o.weight * o.manager_final_rating, 0) / total) * 100) / 100;
      await a.update({ status: "completed", completed_at: new Date(), score, band: bandOf(bands, score) });
    }
  });

  // Tell the other side
  const [employee, manager] = await Promise.all([User.findByPk(a.employee_id), a.manager_id ? User.findByPk(a.manager_id) : null]);
  if (a.status === "completed") {
    for (const u of [employee, manager].filter(Boolean))
      sendQuietly(ctx.company, u.email, "performanceAgreementCompleted", {
        first_name: u.first_name,
        person: employee.fullName(),
        year: a.period_year,
        band: a.band ?? "",
        button: { label: "See the review", url: agreementUrl(a.id) },
      });
  } else {
    const other = side === "employee" ? manager : employee;
    if (other)
      sendQuietly(ctx.company, other.email, "performanceReviewSubmitted", {
        first_name: other.first_name,
        person: ctx.user.fullName(),
        stage: stageName(stage),
        year: a.period_year,
        waiting: a[reviewAt(side === "employee" ? "manager" : "employee", stage)] ? "" : " Yours is still to do.",
        button: { label: "Open the agreement", url: agreementUrl(a.id) },
      });
  }
  return a;
}

/**
 * HR reopens one side's review (initial or final), so they can change it.
 * Reopening a year-end review un-completes the agreement; a mid-year one
 * can't be reopened once either year-end review is in.
 */
async function reopenReview(ctx, a, stage, side) {
  if (!manages(ctx)) throw new Error("Only HR can reopen a review");
  if (!STAGES.includes(stage)) throw new Error("stage must be initial or final");
  if (!["employee", "manager"].includes(side)) throw new Error("side must be employee or manager");
  if (!a[reviewAt(side, stage)]) throw new Error("That review hasn't been submitted");
  if (stage === "initial" && (a.employee_final_review_at || a.manager_final_review_at))
    throw new Error("Year-end reviews are in. Reopen those first");
  await a.update({ [reviewAt(side, stage)]: null, status: "active", completed_at: null, score: null, band: null });
  const who = await User.findByPk(side === "employee" ? a.employee_id : a.manager_id);
  if (who)
    sendQuietly(ctx.company, who.email, "performanceReviewReopened", {
      first_name: who.first_name,
      sender: ctx.user.fullName(),
      stage: stageName(stage),
      year: a.period_year,
      button: { label: "Open the agreement", url: agreementUrl(a.id) },
    });
  return a;
}

async function deleteAgreement(ctx, a) {
  const role = needWriter(ctx, a, "delete the agreement");
  if (role !== "hr" && !["draft", "sent"].includes(a.status)) throw new Error("Only HR can delete an agreement once it's agreed");
  // Its review files go with it (helpers/performanceAttachments.js)
  await require("./performanceAttachments").removeAllFor({ agreementId: a.id });
  await a.destroy();
  return true;
}

// What the caller may see of an objective: the other side's ratings show
// once that side has submitted that stage (HR sees everything)
function objectiveView(ctx, a, o) {
  const role = roleIn(ctx, a);
  const row = o.toJSON();
  const hide = (side) => {
    for (const stage of STAGES)
      if (!a[reviewAt(side, stage)]) {
        row[`${side}_${stage}_rating`] = null;
        row[`${side}_${stage}_comments`] = null;
      }
  };
  if (role === "employee") hide("manager");
  if (role === "manager") hide("employee");
  return row;
}

// Per side: the year-end comments and the manager's extras, when they show
function agreementView(ctx, a) {
  const role = roleIn(ctx, a);
  const shown = (side, stage) => role === "hr" || role === side || !!a[reviewAt(side, stage)];
  return { role, shown };
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

// A list of agreements shows each one's objectives and manager: loaded for
// the whole list the first time one is asked for (as helpers/peoplePage.js)
function asAgreementPage(agreements) {
  let objectives = null;
  let managers = null;
  const page = {
    objectivesOf: async (a) => {
      objectives ??= PerformanceObjective.findAll({ where: { agreement_id: agreements.map((x) => x.id) } }).then((rows) => Map.groupBy(rows, (o) => o.agreement_id));
      return (await objectives).get(a.id) ?? [];
    },
    managerOf: async (a) => {
      managers ??= User.findAll({ where: { id: [...new Set(agreements.map((x) => x.manager_id).filter(Boolean))] } }).then((rows) => new Map(rows.map((u) => [u.id, u])));
      return (await managers).get(a.manager_id) ?? null;
    },
  };
  for (const a of agreements) a.page = page;
  return agreements;
}

/**
 * People and their agreement for a year. scope "team": the caller's reports
 * (and anyone whose agreement names them as manager); "all": everyone (HR).
 */
async function roster(ctx, { year, scope = "team", status, search, department_id }) {
  if (scope === "all" && !manages(ctx)) throw new Error("You don't have permission to see everyone's agreements");
  const agreements = await PerformanceAgreement.findAll({
    where: { period_year: year, ...(scope === "team" ? { manager_id: ctx.user.id } : {}) },
  });
  let ids;
  if (scope === "team") ids = [...new Set([...(await reportsOf(ctx.user.id)), ...agreements.map((a) => a.employee_id)])];
  const where = { status: "active", ...(ids ? { id: ids } : {}) };
  if (!blank(search)) {
    const like = `%${`${search}`.trim()}%`;
    where[Op.or] = [{ first_name: { [Op.iLike]: like } }, { last_name: { [Op.iLike]: like } }, { email: { [Op.iLike]: like } }];
  }
  let users = await User.findAll({ where, order: [["first_name", "ASC"], ["last_name", "ASC"]] });
  // People who left keep their agreement in the list
  const missing = agreements.filter((a) => !users.some((u) => u.id === a.employee_id)).map((a) => a.employee_id);
  if (missing.length && blank(search)) users = users.concat(await User.findAll({ where: { id: missing } }));
  if (!blank(department_id)) {
    const members = await models.DepartmentMember.findAll({ where: { department_id }, attributes: ["user_id"] });
    const inDept = new Set(members.map((m) => m.user_id));
    users = users.filter((u) => inDept.has(u.id));
  }
  if (scope === "all") users = users.filter((u) => !u.is_owner || agreements.some((a) => a.employee_id === u.id));
  asPage(users);
  asAgreementPage(agreements);
  const byUser = new Map(agreements.map((a) => [a.employee_id, a]));
  let rows = users.map((user) => ({ user, agreement: byUser.get(user.id) ?? null }));
  if (status === "none") rows = rows.filter((r) => !r.agreement);
  else if (!blank(status)) rows = rows.filter((r) => r.agreement?.status === status);
  return rows;
}

// Where an agreement is: "Writing", "Waiting for them to agree", "Mid-year review", ...
function stageOf(a) {
  if (!a) return "none";
  if (a.status !== "active") return a.status;
  if (!(a.employee_initial_review_at && a.manager_initial_review_at)) return "mid_year";
  return "year_end";
}

/**
 * The year at a glance, for HR: agreements by stage, review completion,
 * overall ratings, scores by department and the top performers.
 */
async function summary(ctx, year) {
  if (!manages(ctx)) throw new Error("You don't have permission to see the performance summary");
  const rows = await roster(ctx, { year, scope: "all" });
  const agreements = rows.map((r) => r.agreement).filter(Boolean);
  const count = (fn) => agreements.filter(fn).length;
  const { bands } = await settings();
  const completed = agreements.filter((a) => a.status === "completed");
  const users = new Map(rows.map((r) => [r.user.id, r.user]));

  const members = await models.DepartmentMember.findAll({ order: [["is_primary", "DESC"]] });
  const departments = await models.Department.findAll();
  const deptOf = new Map();
  for (const m of members) if (!deptOf.has(m.user_id)) deptOf.set(m.user_id, m.department_id);
  const byDept = new Map();
  for (const a of completed) {
    const d = deptOf.get(a.employee_id) ?? null;
    const e = byDept.get(d) ?? { total: 0, count: 0 };
    e.total += a.score;
    e.count += 1;
    byDept.set(d, e);
  }

  return {
    year,
    people: rows.length,
    without_agreement: rows.length - agreements.length,
    draft: count((a) => a.status === "draft"),
    sent: count((a) => a.status === "sent"),
    active: count((a) => a.status === "active"),
    completed: completed.length,
    mid_year_done: count((a) => a.employee_initial_review_at && a.manager_initial_review_at),
    mid_year_due: count((a) => ["active", "completed"].includes(a.status)),
    average_score: completed.length ? Math.round((completed.reduce((s, a) => s + a.score, 0) / completed.length) * 100) / 100 : null,
    bands: bands.map((b) => ({ label: b.label, count: completed.filter((a) => a.band === b.label).length })),
    departments: [...byDept.entries()]
      .map(([id, e]) => ({ name: departments.find((d) => d.id === id)?.name ?? "No department", average_score: Math.round((e.total / e.count) * 100) / 100, count: e.count }))
      .sort((a, b) => b.average_score - a.average_score),
    top: completed
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((a) => ({ agreement: a, user: users.get(a.employee_id) })),
  };
}

// ---------------------------------------------------------------------------
// Improvement plans
// ---------------------------------------------------------------------------

async function planFor(ctx, id) {
  const p = await ImprovementPlan.findByPk(id);
  const role = p && roleIn(ctx, p);
  if (!p || !role || (role === "employee" && p.status === "draft")) throw new Error("This improvement plan doesn't exist, or isn't yours to see");
  return p;
}

function needPlanWriter(ctx, p, doing) {
  const role = roleIn(ctx, p);
  if (role !== "manager" && role !== "hr") throw new Error(`Only their manager or HR can ${doing}`);
  return role;
}

function cleanGoals(input) {
  const list = input ?? [];
  if (!list.length) throw fail("goals", "Add at least one goal");
  if (list.length > MAX_GOALS) throw fail("goals", `At most ${MAX_GOALS} goals`);
  return list.map((g, i) => {
    const goal = text(g.goal, 500);
    if (!goal) throw fail(`goals.${i}.goal`, "Each goal needs a description");
    return {
      goal,
      objective_id: blank(g.objective_id) ? null : Number(g.objective_id),
      resources: text(g.resources),
      expected_result: text(g.expected_result),
      position: i,
    };
  });
}

function checkDates(start, end) {
  if (!moment(`${start ?? ""}`, "YYYY-MM-DD", true).isValid()) throw fail("start_date", "Choose when it starts");
  if (!moment(`${end ?? ""}`, "YYYY-MM-DD", true).isValid()) throw fail("end_date", "Choose when it ends");
  if (end <= start) throw fail("end_date", "It must end after it starts");
}

/**
 * Writes a plan, as a draft. input: employee_id, manager_id (HR only;
 * default their manager, else the caller), agreement_id, reason,
 * start_date, end_date, goals [{ goal, objective_id, resources, expected_result }].
 */
async function createPlan(ctx, input) {
  const employee = await checkPerson(input.employee_id);
  if (employee.id === Number(ctx.user.id)) throw fail("employee_id", "You can't write your own improvement plan");
  await needLeads(ctx, employee.id, "write improvement plans");
  const reason = text(input.reason);
  if (!reason) throw fail("reason", "Say why it's needed");
  checkDates(input.start_date, input.end_date);
  let managerId = manages(ctx) && !blank(input.manager_id) ? Number(input.manager_id) : manages(ctx) ? (await managerOf(employee.id)) ?? Number(ctx.user.id) : Number(ctx.user.id);
  if (managerId === employee.id) throw fail("manager_id", "Someone else must be their manager");
  await checkPerson(managerId, "manager_id");
  let agreementId = null;
  if (!blank(input.agreement_id)) {
    const a = await PerformanceAgreement.findByPk(input.agreement_id);
    if (!a || a.employee_id !== employee.id) throw fail("agreement_id", "Choose one of their agreements");
    agreementId = a.id;
  }
  const goals = cleanGoals(input.goals);
  if (goals.some((g) => g.objective_id) && !agreementId) throw fail("goals", "Link the plan to their agreement to tie goals to objectives");
  if (agreementId) {
    const ids = new Set((await PerformanceObjective.findAll({ where: { agreement_id: agreementId } })).map((o) => o.id));
    goals.forEach((g, i) => {
      if (g.objective_id && !ids.has(g.objective_id)) throw fail(`goals.${i}.objective_id`, "Choose an objective from the agreement");
    });
  }
  return sequelize.transaction(async () => {
    const p = await ImprovementPlan.create({
      employee_id: employee.id,
      manager_id: managerId,
      agreement_id: agreementId,
      reason,
      start_date: input.start_date,
      end_date: input.end_date,
      created_by: ctx.user.id,
    });
    await ImprovementPlanGoal.bulkCreate(goals.map((g) => ({ ...g, plan_id: p.id })));
    return p;
  });
}

// Changes a draft plan: reason, dates and the whole list of goals
async function updatePlan(ctx, p, input) {
  needPlanWriter(ctx, p, "change the plan");
  if (p.status !== "draft") throw new Error("It's been sent, so it can't be changed. Record changes in a review");
  const changes = {};
  if (input.reason !== undefined) {
    changes.reason = text(input.reason);
    if (!changes.reason) throw fail("reason", "Say why it's needed");
  }
  const start = input.start_date ?? p.start_date;
  const end = input.end_date ?? p.end_date;
  checkDates(start, end);
  Object.assign(changes, { start_date: start, end_date: end });
  const goals = input.goals ? cleanGoals(input.goals) : null;
  return sequelize.transaction(async () => {
    await p.update(changes);
    if (goals) {
      await ImprovementPlanGoal.destroy({ where: { plan_id: p.id } });
      await ImprovementPlanGoal.bulkCreate(goals.map((g) => ({ ...g, plan_id: p.id })));
    }
    return p;
  });
}

async function sendPlan(ctx, p) {
  needPlanWriter(ctx, p, "send the plan");
  if (p.status !== "draft") throw new Error("It's already been sent");
  await p.update({ status: "sent", sent_at: new Date() });
  const employee = await User.findByPk(p.employee_id);
  sendQuietly(ctx.company, employee.email, "improvementPlanSent", {
    first_name: employee.first_name,
    sender: ctx.user.fullName(),
    start: dayText(p.start_date),
    end: dayText(p.end_date),
    button: { label: "Read the plan", url: planUrl(p.id) },
  });
  return p;
}

// The person acknowledges the plan (with optional comments): it starts
async function acceptPlan(ctx, p, comments) {
  if (roleIn(ctx, p) !== "employee") throw new Error("Only the person it's for can accept it");
  if (p.status !== "sent") throw new Error("It isn't waiting for you");
  await p.update({ status: "active", accepted_at: new Date(), employee_comments: text(comments) });
  const manager = p.manager_id ? await User.findByPk(p.manager_id) : null;
  if (manager)
    sendQuietly(ctx.company, manager.email, "improvementPlanAccepted", {
      first_name: manager.first_name,
      person: ctx.user.fullName(),
      button: { label: "Open the plan", url: planUrl(p.id) },
    });
  return p;
}

// Progress and result on a goal, while the plan runs
async function reviewGoal(ctx, goal, { progress, actual_result }) {
  const p = await planFor(ctx, goal.plan_id);
  needPlanWriter(ctx, p, "review goals");
  if (p.status !== "active") throw new Error("Goals are reviewed while the plan is running");
  const changes = { last_reviewed_at: new Date() };
  if (progress !== undefined && progress !== null) {
    const value = Math.round(Number(progress));
    if (!Number.isFinite(value) || value < 0 || value > 100) throw fail("progress", "Progress runs from 0 to 100");
    changes.progress = value;
  }
  if (actual_result !== undefined) changes.actual_result = text(actual_result);
  return goal.update(changes);
}

/**
 * A check-in: initial, mid or final, once each. The final one records the
 * outcome (achieved | not_achieved | extended) and completes the plan.
 * file_ids: up to 5 files the manager uploaded for it.
 */
async function addPlanReview(ctx, p, { stage, notes, outcome, outcome_notes, file_ids: fileIds }) {
  const attachments = require("./performanceAttachments");
  needPlanWriter(ctx, p, "review the plan");
  if (p.status !== "active") throw new Error(p.status === "sent" ? "They haven't accepted the plan yet" : "The plan isn't running");
  if (!PLAN_STAGES.includes(stage)) throw fail("stage", "Choose initial, mid or final");
  const body = text(notes);
  if (!body) throw fail("notes", "Write how it's going");
  if (await ImprovementPlanReview.findOne({ where: { plan_id: p.id, stage } })) throw fail("stage", `The ${stage} review is already done`);
  if (stage === "final" && !OUTCOMES.includes(outcome)) throw fail("outcome", "Choose the outcome");
  const files = await attachments.checkPlanFiles(ctx, fileIds);
  const review = await sequelize.transaction(async () => {
    const r = await ImprovementPlanReview.create({ plan_id: p.id, stage, notes: body, reviewed_by: ctx.user.id });
    if (files.length) await attachments.attachToPlanReview(ctx, p, r, files);
    if (stage === "final") await p.update({ status: "completed", completed_at: new Date(), outcome, outcome_notes: text(outcome_notes) });
    return r;
  });
  const employee = await User.findByPk(p.employee_id);
  sendQuietly(ctx.company, employee.email, "improvementPlanReview", {
    first_name: employee.first_name,
    sender: ctx.user.fullName(),
    stage: stage === "mid" ? "mid-point" : stage,
    button: { label: "See the plan", url: planUrl(p.id) },
  });
  return review;
}

async function cancelPlan(ctx, p) {
  needPlanWriter(ctx, p, "cancel the plan");
  if (["completed", "cancelled"].includes(p.status)) throw new Error("It's already finished");
  if (p.status === "draft") {
    await p.destroy();
    return null;
  }
  await p.update({ status: "cancelled", cancelled_at: new Date() });
  return p;
}

/**
 * Plans the caller can see. scope "mine": their own (not drafts); "team":
 * where they're the manager; "all": everyone's (HR).
 */
async function plans(ctx, { scope = "mine", status, employee_id }) {
  const where = {};
  if (scope === "mine") Object.assign(where, { employee_id: ctx.user.id, status: { [Op.ne]: "draft" } });
  else if (scope === "team") where.manager_id = ctx.user.id;
  else if (!manages(ctx)) throw new Error("You don't have permission to see everyone's improvement plans");
  if (!blank(employee_id)) {
    if (scope === "all" || manages(ctx)) where.employee_id = employee_id;
    else if (scope === "team") where.employee_id = employee_id;
  }
  if (!blank(status)) where.status = status;
  return ImprovementPlan.findAll({ where, order: [["createdAt", "DESC"]] });
}

// ---------------------------------------------------------------------------
// Daily reminders
// ---------------------------------------------------------------------------

const REMIND_BEFORE = 14;

/**
 * A company's reminders for its date `today`: 14 days before each deadline
 * and on it, to whoever still owes something (managers with drafts, people
 * with agreements to agree, either side with a review to submit); and plans
 * ending today with no final review, to their manager.
 */
async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await Company.findByPk(companyId);
    const s = await PerformanceSetting.findOne();
    let reminded = 0;
    const remind = async (userId, what, deadline, url) => {
      const u = await User.findByPk(userId);
      if (!u || u.status !== "active") return;
      reminded += 1;
      sendQuietly(company, u.email, "performanceReminder", {
        first_name: u.first_name,
        what,
        deadline: dayText(deadline),
        due: deadline === today ? "today" : `on ${dayText(deadline)}`,
        button: { label: "Open it", url },
      });
    };
    const year = Number(today.substring(0, 4));
    const due = (mmdd) => {
      const d = deadlineIn(year, mmdd);
      return d && (d === today || moment(d).subtract(REMIND_BEFORE, "days").format("YYYY-MM-DD") === today) ? d : null;
    };
    if (s) {
      const agreements = await PerformanceAgreement.findAll({ where: { period_year: year, status: { [Op.in]: ["draft", "sent", "active"] } } });
      const people = new Map((await User.findAll({ where: { id: [...new Set(agreements.map((a) => a.employee_id))] } })).map((u) => [u.id, u]));
      const name = (a) => people.get(a.employee_id)?.fullName() ?? "someone";
      const d1 = due(s.agreement_by);
      if (d1)
        for (const a of agreements) {
          if (a.status === "draft" && a.manager_id) await remind(a.manager_id, `${name(a)}'s ${year} performance agreement, to finish and send`, d1, agreementUrl(a.id));
          if (a.status === "sent") await remind(a.employee_id, `your ${year} performance agreement, to read and agree`, d1, agreementUrl(a.id));
        }
      for (const [stage, mmdd] of [["initial", s.mid_year_by], ["final", s.year_end_by]]) {
        const d = due(mmdd);
        if (!d) continue;
        for (const a of agreements.filter((x) => x.status === "active")) {
          if (stage === "final" && !(a.employee_initial_review_at && a.manager_initial_review_at)) continue;
          if (!a[reviewAt("employee", stage)]) await remind(a.employee_id, `your ${stageName(stage)} review`, d, agreementUrl(a.id));
          if (!a[reviewAt("manager", stage)] && a.manager_id) await remind(a.manager_id, `${name(a)}'s ${stageName(stage)} review`, d, agreementUrl(a.id));
        }
      }
    }
    const ending = await ImprovementPlan.findAll({ where: { status: "active", end_date: today } });
    for (const p of ending) {
      const employee = await User.findByPk(p.employee_id);
      if (p.manager_id) await remind(p.manager_id, `${employee?.fullName() ?? "someone"}'s improvement plan: its final review`, today, planUrl(p.id));
    }
    return { reminded };
  });
}

module.exports = {
  STAGES,
  PLAN_STAGES,
  OUTCOMES,
  settings,
  saveSettings,
  saveValues,
  bandOf,
  manages,
  roleIn,
  agreementFor,
  createAgreement,
  updateAgreement,
  sendAgreement,
  respondToAgreement,
  setProgress,
  rateObjective,
  submitReview,
  reopenReview,
  checkReviewOpen,
  stageName,
  deleteAgreement,
  objectiveView,
  agreementView,
  objectivesOf,
  roster,
  stageOf,
  summary,
  planFor,
  createPlan,
  updatePlan,
  sendPlan,
  acceptPlan,
  reviewGoal,
  addPlanReview,
  cancelPlan,
  plans,
  runDaily,
  todayIn,
};

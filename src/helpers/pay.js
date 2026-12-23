const moment = require("moment");
const { Op } = require("sequelize");
const { models, sequelize } = require("../../database/models");
const { asPage } = require("./peoplePage");
const RequestError = require("../utils/RequestError");
const { isManagerOf } = require("./orgChart");

const { Compensation, CompensationField, Benefit, UserBenefit, User, JobApplicationOffer } = models;

// Pay and benefits, ported from yep-api's helpers/compensation.js and its
// benefits. See the pay migration for the tables.
//
// HR (pay.manage) records each person's pay changes, keeps extra fields for
// them, keeps the benefits catalogue and enrols people. Everyone sees their
// own pay and benefits; managers see their reports' (read only).

const PAY_SCHEDULES = ["salary", "hourly"];
const PAY_TYPES = ["full_time", "part_time"];
const PAY_PERS = ["month", "week", "day", "hour"];
const OVERTIME_STATUSES = ["exempt", "non_exempt"];
const CHANGE_REASONS = ["new_hire", "salary_increment", "promotion", "transition_to_full_time", "other"];
const FIELD_TYPES = ["text", "number", "date", "choice"];
const CATEGORIES = ["health", "pension", "insurance", "allowance", "other"];

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const isDate = (v) => moment(v, "YYYY-MM-DD", true).isValid();
const text = (v, max = 5000) => (blank(v) ? null : `${v}`.trim().substring(0, max));
const today = () => moment().format("YYYY-MM-DD");

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

const manages = (ctx) => ctx.can("pay.manage");

// HR, the person, or their manager
async function canView(ctx, userId) {
  if (manages(ctx) || Number(ctx.user.id) === Number(userId)) return true;
  return isManagerOf(ctx.user.id, userId);
}

async function needView(ctx, userId) {
  if (!(await canView(ctx, userId))) throw new Error("You can only see your own pay and benefits, or the people you manage");
}

// ---------------------------------------------------------------------------
// Compensation entries
// ---------------------------------------------------------------------------

const ENUMS = { pay_schedule: PAY_SCHEDULES, pay_type: PAY_TYPES, pay_per: PAY_PERS, overtime_status: OVERTIME_STATUSES, change_reason: CHANGE_REASONS };
const REQUIRED = { pay_schedule: "Choose salary or hourly", pay_type: "Choose full or part time", pay_rate: "Enter the pay rate", pay_per: "Choose what the rate is per", overtime_status: "Choose whether overtime is paid" };
const FIELDS = [...Object.keys(REQUIRED), "effective_date", "currency", "change_reason", "comment"];

/**
 * Checks and cleans an entry's standard fields. Creating needs every
 * required field; updating checks only what was sent.
 */
function cleanEntry(input, { creating, currency }) {
  const out = {};
  for (const [f, message] of Object.entries(REQUIRED)) if ((creating || input[f] !== undefined) && blank(input[f])) throw fail(f, message);
  for (const [f, values] of Object.entries(ENUMS)) if (!blank(input[f]) && !values.includes(input[f])) throw fail(f, `Choose one of: ${values.join(", ")}`);
  if (!blank(input.pay_rate)) {
    const rate = Number(input.pay_rate);
    if (!Number.isFinite(rate) || rate <= 0) throw fail("pay_rate", "The pay rate must be more than 0");
    if (Math.round(rate * 100) / 100 !== rate) throw fail("pay_rate", "At most 2 decimal places");
    if (rate >= 1e10) throw fail("pay_rate", "That's too large");
  }
  if (!blank(input.currency) && !/^[A-Za-z]{3}$/.test(`${input.currency}`.trim())) throw fail("currency", "Use a 3-letter code, e.g. GHS");
  if (!blank(input.effective_date)) {
    if (!isDate(input.effective_date)) throw fail("effective_date", "Choose a date");
    if (input.effective_date > moment().add(1, "year").format("YYYY-MM-DD")) throw fail("effective_date", "It can't be more than a year ahead");
  }
  for (const f of FIELDS) {
    if (input[f] === undefined) continue;
    let v = typeof input[f] === "string" ? input[f].trim() : input[f];
    if (v === "") v = null;
    if (f === "currency") v = (v || currency || "GHS").toUpperCase();
    if (f === "comment") v = text(v);
    out[f] = v;
  }
  if (creating && !out.currency) out.currency = (currency || "GHS").toUpperCase();
  return out;
}

// The date an entry counts from
const startsOn = (e) => e.effective_date || moment(e.createdAt).format("YYYY-MM-DD");

// Newest first
const sortHistory = (entries) => [...entries].sort((a, b) => startsOn(b).localeCompare(startsOn(a)) || new Date(b.createdAt) - new Date(a.createdAt));

// The entry in force today (or on the date given), and the next one after it
function currentAndUpcoming(entries, on = null) {
  const sorted = sortHistory(entries);
  const now = on ?? today();
  const current = sorted.find((e) => startsOn(e) <= now) ?? null;
  const future = sorted.filter((e) => startsOn(e) > now);
  return { current, upcoming: future.length ? future[future.length - 1] : null };
}

async function history(userId) {
  const entries = sortHistory(await Compensation.findAll({ where: { user_id: userId } }));
  return { ...currentAndUpcoming(entries), history: entries };
}

// ---------------------------------------------------------------------------
// Extra fields
// ---------------------------------------------------------------------------

const activeFields = () => CompensationField.findAll({ where: { active: true }, order: [["position", "ASC"], ["id", "ASC"]] });

/**
 * Checks values for HR's extra fields, [{ field_id, value }] with values as
 * text. Returns the snapshot to store. Values an entry holds for archived
 * fields (kept) stay.
 */
function checkCustomValues(fields, input = [], kept = []) {
  const byId = new Map(fields.map((f) => [String(f.id), f]));
  const given = new Map();
  for (const item of input ?? []) {
    const id = String(item.field_id);
    if (!byId.has(id)) throw fail("custom_values", "That extra field doesn't exist or is archived");
    given.set(id, item.value);
  }
  const rows = [];
  for (const f of fields) {
    const raw = given.get(String(f.id));
    const value = blank(raw) ? "" : `${raw}`.trim();
    const bad = (message) => fail(`custom_values.${f.id}`, `${f.label}: ${message}`);
    if (!value) {
      if (f.required) throw bad("this is required");
      continue;
    }
    let v = value;
    if (f.type === "text" && value.length > 1000) throw bad("keep it under 1000 characters");
    if (f.type === "number") {
      v = Number(value);
      if (!Number.isFinite(v)) throw bad("enter a number");
    }
    if (f.type === "date" && !isDate(value)) throw bad("choose a date");
    if (f.type === "choice" && !(f.options ?? []).includes(value)) throw bad(`choose one of: ${(f.options ?? []).join(", ")}`);
    rows.push({ field_id: f.id, label: f.label, type: f.type, value: v });
  }
  const activeIds = new Set(fields.map((f) => f.id));
  return [...rows, ...(kept ?? []).filter((k) => !activeIds.has(k.field_id))];
}

async function recordPay(ctx, input) {
  const user = blank(input.user_id) ? null : await User.findByPk(input.user_id);
  if (!user) throw fail("user_id", "Choose someone");
  const entry = cleanEntry(input, { creating: true, currency: ctx.company.currency });
  const custom_values = checkCustomValues(await activeFields(), input.custom_values);
  let offerId = null;
  if (!blank(input.job_application_offer_id)) {
    const offer = await JobApplicationOffer.findByPk(input.job_application_offer_id);
    if (!offer) throw fail("job_application_offer_id", "That offer doesn't exist");
    offerId = offer.id;
  }
  return Compensation.create({ ...entry, user_id: user.id, custom_values, job_application_offer_id: offerId, created_by: ctx.user.id });
}

async function updatePay(ctx, entry, input) {
  const changes = cleanEntry(input, { creating: false, currency: ctx.company.currency });
  if (input.custom_values !== undefined) changes.custom_values = checkCustomValues(await activeFields(), input.custom_values, entry.custom_values);
  return entry.update(changes);
}

/**
 * Saves an extra field. input: label, type (on create), options (choice),
 * required, active.
 */
async function saveField(ctx, field, input) {
  const label = input.label === undefined ? field?.label : text(input.label, 200);
  if (!label) throw fail("label", "Give the field a name");
  const clash = await CompensationField.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("label")), label.toLowerCase()) });
  if (clash && clash.id !== field?.id) throw fail("label", `There's already a field called "${clash.label}"`);
  const type = field ? field.type : input.type;
  if (!FIELD_TYPES.includes(type)) throw fail("type", "Choose text, number, date or choice");
  let options = field?.options ?? [];
  if (input.options !== undefined && input.options !== null) {
    options = [...new Set(input.options.map((o) => `${o}`.trim()).filter(Boolean))];
  }
  if (type === "choice" && options.length < 2) throw fail("options", "Give at least two choices");
  const values = { label, options: type === "choice" ? options : [] };
  if (input.required !== undefined && input.required !== null) values.required = !!input.required;
  if (input.active !== undefined && input.active !== null) values.active = !!input.active;
  if (field) return field.update(values);
  const position = (await CompensationField.max("position")) ?? -1;
  return CompensationField.create({ ...values, type, position: position + 1, created_by: ctx.user.id });
}

// ---------------------------------------------------------------------------
// Benefits
// ---------------------------------------------------------------------------

async function saveBenefit(benefit, input) {
  const name = input.name === undefined ? benefit?.name : text(input.name, 150);
  if (!name) throw fail("name", "Give the benefit a name");
  const clash = await Benefit.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("name")), name.toLowerCase()) });
  if (clash && clash.id !== benefit?.id) throw fail("name", `There's already a benefit called "${clash.name}"`);
  const values = { name };
  if (input.category !== undefined) {
    if (!CATEGORIES.includes(input.category)) throw fail("category", `Choose one of: ${CATEGORIES.join(", ")}`);
    values.category = input.category;
  }
  if (input.provider !== undefined) values.provider = text(input.provider, 150);
  if (input.description !== undefined) values.description = text(input.description);
  if (input.active !== undefined && input.active !== null) values.active = !!input.active;
  return benefit ? benefit.update(values) : Benefit.create(values);
}

function cleanEnrolment(input) {
  const out = {};
  for (const f of ["coverage_start", "coverage_end"]) {
    if (input[f] === undefined) continue;
    if (!blank(input[f]) && !isDate(input[f])) throw fail(f, "Choose a date");
    out[f] = blank(input[f]) ? null : input[f];
  }
  if (out.coverage_start && out.coverage_end && out.coverage_end < out.coverage_start) throw fail("coverage_end", "Coverage must end after it starts");
  if (input.reference !== undefined) out.reference = text(input.reference, 150);
  if (input.dependants !== undefined) out.dependants = text(input.dependants);
  if (input.notes !== undefined) out.notes = text(input.notes);
  return out;
}

async function enrol(input) {
  const user = blank(input.user_id) ? null : await User.findByPk(input.user_id);
  if (!user) throw fail("user_id", "Choose someone");
  const benefit = blank(input.benefit_id) ? null : await Benefit.findByPk(input.benefit_id);
  if (!benefit) throw fail("benefit_id", "Choose a benefit");
  if (!benefit.active) throw fail("benefit_id", `${benefit.name} is archived`);
  if (await UserBenefit.findOne({ where: { user_id: user.id, benefit_id: benefit.id } })) throw fail("benefit_id", `${user.fullName()} already has ${benefit.name}`);
  return UserBenefit.create({ ...cleanEnrolment(input), user_id: user.id, benefit_id: benefit.id });
}

/**
 * Enrols several people in one benefit with the same details (coverage
 * dates, notes), all or none: anyone already in it, or not found, stops
 * the lot and is named. Returns the new enrolments.
 */
async function enrolMany(benefitId, userIds, input = {}) {
  const ids = [...new Set((userIds ?? []).map(String))];
  if (!ids.length) throw fail("user_ids", "Choose at least one person");
  const benefit = blank(benefitId) ? null : await Benefit.findByPk(benefitId);
  if (!benefit) throw fail("benefit_id", "Choose a benefit");
  if (!benefit.active) throw fail("benefit_id", `${benefit.name} is archived`);
  const users = await User.findAll({ where: { id: ids } });
  if (users.length !== ids.length) throw fail("user_ids", "Choose people from the list");
  const already = await UserBenefit.findAll({ where: { benefit_id: benefit.id, user_id: ids } });
  if (already.length) {
    const names = users.filter((u) => already.some((a) => a.user_id === u.id)).map((u) => u.fullName());
    throw fail("user_ids", `${names.join(", ")} already ${names.length === 1 ? "has" : "have"} ${benefit.name}`);
  }
  const details = cleanEnrolment(input);
  return sequelize.transaction(async (transaction) => {
    const out = [];
    for (const u of users) out.push(await UserBenefit.create({ ...details, user_id: u.id, benefit_id: benefit.id }, { transaction }));
    return out;
  });
}

// Is an enrolment covering someone today?
const covering = (ub, on = today()) => (!ub.coverage_start || ub.coverage_start <= on) && (!ub.coverage_end || ub.coverage_end >= on);

/**
 * Everyone's current pay and benefits, for HR's Pay page: active people
 * (and invited ones), each with their entries and enrolments.
 */
async function overview({ search, department_id }) {
  const where = { status: { [Op.in]: ["active", "invited"] } };
  if (!blank(search)) {
    const like = `%${`${search}`.trim()}%`;
    where[Op.or] = [{ first_name: { [Op.iLike]: like } }, { last_name: { [Op.iLike]: like } }, { email: { [Op.iLike]: like } }];
  }
  let users = await User.findAll({ where, order: [["first_name", "ASC"], ["last_name", "ASC"]] });
  if (!blank(department_id)) {
    const members = await models.DepartmentMember.findAll({ where: { department_id }, attributes: ["user_id"] });
    const ids = new Set(members.map((m) => m.user_id));
    users = users.filter((u) => ids.has(u.id));
  }
  const ids = users.map((u) => u.id);
  const [entries, enrolments] = await Promise.all([Compensation.findAll({ where: { user_id: ids } }), UserBenefit.findAll({ where: { user_id: ids } })]);
  const entriesOf = Map.groupBy(entries, (e) => e.user_id);
  const enrolmentsOf = Map.groupBy(enrolments, (b) => b.user_id);
  return asPage(users).map((user) => {
    const { current, upcoming } = currentAndUpcoming(entriesOf.get(user.id) ?? []);
    return { user, current, upcoming, benefit_count: (enrolmentsOf.get(user.id) ?? []).filter((b) => covering(b)).length };
  });
}

module.exports = {
  PAY_SCHEDULES,
  PAY_TYPES,
  PAY_PERS,
  OVERTIME_STATUSES,
  CHANGE_REASONS,
  FIELD_TYPES,
  CATEGORIES,
  manages,
  canView,
  needView,
  history,
  currentAndUpcoming,
  activeFields,
  recordPay,
  updatePay,
  saveField,
  saveBenefit,
  enrol,
  enrolMany,
  cleanEnrolment,
  covering,
  overview,
  startsOn,
  cleanEntry,
};

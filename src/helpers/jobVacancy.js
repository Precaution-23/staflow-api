const crypto = require("crypto");
const moment = require("moment");
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");

const { JobVacancy, Department, User } = models;

// Job openings (as in yep-api's helpers/jobVacancy.js). The GraphQL
// arguments keep yep's names: unit_id is the department.

const EDITABLE_FIELDS = [
  "title",
  "unit_id",
  "hiring_manager_id",
  "employment_type",
  "workplace_type",
  "location",
  "summary",
  "description",
  "responsibilities",
  "benefits",
  "openings",
  "salary_min",
  "salary_max",
  "salary_currency",
  "show_salary",
  "closing_date",
];

// Columns that can't be cleared; a null sent for these is ignored
const REQUIRED_FIELDS = ["title", "employment_type", "workplace_type", "openings", "salary_currency", "show_salary"];

const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const today = () => moment().format("YYYY-MM-DD");

function slugify(text) {
  return `${text}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 60)
    .replace(/-+$/g, "");
}

// e.g. "Senior Software Engineer" -> "senior-software-engineer-3f9a1c".
// Slugs are unique across StaFlow, but row-level security only shows this
// company's, so the random part does the work.
async function generateSlug(title) {
  const base = slugify(title) || "job";
  for (let i = 0; i < 5; i++) {
    const slug = `${base}-${crypto.randomBytes(3).toString("hex")}`;
    if (!(await JobVacancy.findOne({ where: { slug } }))) return slug;
  }
  throw new Error("Could not generate a unique link for this vacancy");
}

// A department of this company, or null
const findUnit = (id) => (isBlank(id) ? null : Department.findByPk(id));
// Someone in this company, or null
const findUser = (id) => (isBlank(id) ? null : User.findByPk(id));

/**
 * Checks vacancy fields. On update only the fields sent are checked;
 * `current` is the saved record, for the salary range when only one side
 * changes. Returns errors.
 */
async function validate(args, current = null) {
  const errors = [];
  const creating = current === null;
  const sent = (f) => args[f] !== undefined;

  if (creating || sent("title")) {
    if (isBlank(args.title)) errors.push({ field: "title", message: "Title cannot be empty" });
    else if (args.title.trim().length > 255) errors.push({ field: "title", message: "Title cannot be longer than 255 characters" });
  }
  if (sent("unit_id") && args.unit_id !== null && !(await findUnit(args.unit_id))) {
    errors.push({ field: "unit_id", message: "Invalid department" });
  }
  if (sent("hiring_manager_id") && args.hiring_manager_id !== null) {
    const manager = await findUser(args.hiring_manager_id);
    if (!manager || manager.status === "disabled") errors.push({ field: "hiring_manager_id", message: "Invalid hiring manager" });
  }
  if (sent("employment_type") && args.employment_type !== null && !JobVacancy.EMPLOYMENT_TYPES.includes(args.employment_type)) {
    errors.push({ field: "employment_type", message: `Employment type must be one of: ${JobVacancy.EMPLOYMENT_TYPES.join(", ")}` });
  }
  if (sent("workplace_type") && args.workplace_type !== null && !JobVacancy.WORKPLACE_TYPES.includes(args.workplace_type)) {
    errors.push({ field: "workplace_type", message: `Workplace type must be one of: ${JobVacancy.WORKPLACE_TYPES.join(", ")}` });
  }
  if (sent("openings") && args.openings !== null && (!Number.isInteger(args.openings) || args.openings < 1)) {
    errors.push({ field: "openings", message: "Number of openings must be at least 1" });
  }
  ["salary_min", "salary_max"].forEach((f) => {
    if (sent(f) && args[f] !== null && args[f] < 0) errors.push({ field: f, message: "Salary cannot be negative" });
  });
  const min = sent("salary_min") ? args.salary_min : current?.salary_min;
  const max = sent("salary_max") ? args.salary_max : current?.salary_max;
  if (min != null && max != null && Number(max) < Number(min)) {
    errors.push({ field: "salary_max", message: "Maximum salary must be greater than or equal to minimum" });
  }
  if (sent("salary_currency") && args.salary_currency !== null && !/^[A-Z]{3}$/.test(`${args.salary_currency}`)) {
    errors.push({ field: "salary_currency", message: "Currency must be a 3-letter ISO code, e.g. GHS" });
  }
  if (sent("closing_date") && args.closing_date !== null) {
    if (!moment(args.closing_date, "YYYY-MM-DD", true).isValid()) {
      errors.push({ field: "closing_date", message: "Closing date must be in YYYY-MM-DD format" });
    } else if (args.closing_date < today() && args.closing_date !== current?.closing_date) {
      errors.push({ field: "closing_date", message: "Closing date cannot be in the past" });
    }
  }
  return errors;
}

// Rules a vacancy must meet before it can go live
function validateForPublish(vacancy) {
  const errors = [];
  if (isBlank(vacancy.title)) errors.push({ field: "title", message: "Title is required to publish" });
  if (isBlank(vacancy.description)) errors.push({ field: "description", message: "A job description is required to publish" });
  if (vacancy.closing_date && vacancy.closing_date < today()) {
    errors.push({ field: "closing_date", message: "Closing date has passed. Update it before publishing" });
  }
  return errors;
}

// The editable fields that were sent, as columns (unit_id → department_id)
function pickParams(args) {
  const params = {};
  EDITABLE_FIELDS.forEach((f) => {
    if (args[f] === null && REQUIRED_FIELDS.includes(f)) return;
    if (args[f] !== undefined) params[f] = typeof args[f] === "string" ? args[f].trim() : args[f];
  });
  for (const f of ["location", "summary", "description", "responsibilities", "benefits", "closing_date"]) {
    if (params[f] === "") params[f] = null;
  }
  if ("unit_id" in params) {
    params.department_id = isBlank(params.unit_id) ? null : Number(params.unit_id);
    delete params.unit_id;
  }
  if ("hiring_manager_id" in params) params.hiring_manager_id = isBlank(params.hiring_manager_id) ? null : Number(params.hiring_manager_id);
  return params;
}

// Checks panel member ids: people in this company who haven't been turned off
async function checkPanel(ids) {
  const panel = [...new Set((ids || []).map(Number))];
  if (panel.length > 10) throw new Error("Add up to 10 panel members");
  for (const id of panel) {
    const user = Number.isInteger(id) ? await User.findByPk(id) : null;
    if (!user || user.status === "disabled") throw new Error(`Panel member ${id} was not found`);
  }
  return panel;
}

const fail = (errors) => new RequestError(errors);

module.exports = { EDITABLE_FIELDS, generateSlug, validate, validateForPublish, pickParams, checkPanel, findUnit, findUser, isBlank, fail };

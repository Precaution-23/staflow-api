const { Op } = require("sequelize");
const { sequelize, models } = require("../../database/models");
const { storeDocument, checkDocument, deleteFile } = require("./files");
const { sendQuietly, webUrl } = require("./email");

const { JobApplication, JobApplicationStageHistory, User, File } = models;

// Candidates (as in yep-api's helpers/jobApplication.js)

const MAX_FILE_MB = 3;
const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";

// ---------------------------------------------------------------------------
// Applicant details and files
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

function isHttpUrl(value) {
  try {
    const u = new URL(`${value}`.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const fileInput = (args, field) => ({
  file_name: args[`${field}_file_name`],
  file_type: args[`${field}_file_type`],
  data: args[`${field}_data`],
});

/**
 * Checks the applicant's details and files. Returns errors. The cover
 * letter is optional, but its three fields go together.
 */
function validateApplication(args) {
  const errors = [];
  [
    ["first_name", "First name"],
    ["last_name", "Last name"],
  ].forEach(([f, label]) => {
    if (isBlank(args[f])) errors.push({ field: f, message: `${label} is required` });
    else if (`${args[f]}`.trim().length > 100) errors.push({ field: f, message: `${label} is too long` });
  });
  if (isBlank(args.email) || !EMAIL_RE.test(`${args.email}`.trim()) || `${args.email}`.trim().length > 254) {
    errors.push({ field: "email", message: "Enter a valid email address" });
  }
  if (isBlank(args.phone) || !PHONE_RE.test(`${args.phone}`.trim())) errors.push({ field: "phone", message: "Enter a valid phone number" });
  ["linkedin_url", "portfolio_url"].forEach((f) => {
    if (!isBlank(args[f]) && (!isHttpUrl(args[f]) || `${args[f]}`.length > 500)) {
      errors.push({ field: f, message: "Enter a full link starting with https://" });
    }
  });

  if ([args.cv_file_name, args.cv_file_type, args.cv_data].some(isBlank)) {
    errors.push({ field: "cv_data", message: "Attach your CV" });
  } else {
    errors.push(...checkDocument("hiring", fileInput(args, "cv"), { field: "cv", label: "CV" }));
  }
  const coverFields = ["cover_letter_file_name", "cover_letter_file_type", "cover_letter_data"];
  const coverSent = coverFields.filter((f) => !isBlank(args[f])).length;
  if (coverSent > 0 && coverSent < coverFields.length) {
    errors.push({ field: "cover_letter_data", message: "Cover letter upload is incomplete. Attach the file again" });
  } else if (coverSent === coverFields.length) {
    errors.push(...checkDocument("hiring", fileInput(args, "cover_letter"), { field: "cover_letter", label: "Cover letter" }));
  }
  return errors;
}

function applicantParams(args) {
  const clean = (v) => (isBlank(v) ? null : `${v}`.trim());
  return {
    first_name: clean(args.first_name),
    last_name: clean(args.last_name),
    email: clean(args.email).toLowerCase(),
    phone: clean(args.phone),
    linkedin_url: clean(args.linkedin_url),
    portfolio_url: clean(args.portfolio_url),
  };
}

// Saves the CV (and cover letter). Returns { columns, files } so the files
// can be removed if saving the application fails.
async function storeApplicationFiles(args, uploadedBy = null) {
  const files = [];
  try {
    const cv = await storeDocument("hiring", fileInput(args, "cv"), { field: "cv", label: "CV", uploadedBy });
    files.push(cv);
    let cover = null;
    if (!isBlank(args.cover_letter_data)) {
      cover = await storeDocument("hiring", fileInput(args, "cover_letter"), { field: "cover_letter", label: "Cover letter", uploadedBy });
      files.push(cover);
    }
    return { columns: { cv_file_id: cv.id, cover_letter_file_id: cover?.id ?? null }, files };
  } catch (error) {
    await removeFiles(files);
    throw error;
  }
}

const removeFiles = (files) => Promise.all(files.filter(Boolean).map((f) => deleteFile(f).catch((e) => console.error("Could not delete", f.path, e.message))));

// ---------------------------------------------------------------------------
// Rate limiting the public form (per process)
// ---------------------------------------------------------------------------

const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const attempts = new Map();
const recentAttempts = (ip) => (attempts.get(ip || "unknown") || []).filter((t) => Date.now() - t < RATE_WINDOW_MS);

// True once this IP has sent RATE_LIMIT applications in the window. Only
// valid submissions count, so typos in the form don't.
const isRateLimited = (ip) => recentAttempts(ip).length >= RATE_LIMIT;

function recordApplication(ip) {
  const now = Date.now();
  attempts.set(ip || "unknown", [...recentAttempts(ip), now]);
  if (attempts.size > 10000) {
    for (const [k, times] of attempts) if (!times.some((t) => now - t < RATE_WINDOW_MS)) attempts.delete(k);
  }
}
const resetRateLimits = () => attempts.clear();

// ---------------------------------------------------------------------------
// HR list filters
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Start of the day (or of the next day, with endOfDay) in UTC
function dayBoundary(value, label, endOfDay) {
  const text = `${value}`.trim();
  const date = new Date(`${text}T00:00:00.000Z`);
  if (!DATE_RE.test(text) || Number.isNaN(date.getTime())) throw new Error(`${label} must be a date like 2026-01-31`);
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

// The where clause for the application list, shared with the stage counts
// so they always match
function applicationWhere({ job_vacancy_id, unit_id, stage, search, applied_from, applied_to } = {}) {
  const where = {};
  if (job_vacancy_id) where.job_vacancy_id = job_vacancy_id;
  if (stage && stage !== "all") where.stage = stage;
  const and = [];
  if (unit_id) {
    const unit = Number(unit_id);
    if (!Number.isInteger(unit)) throw new Error("unit_id must be a number");
    and.push({ job_vacancy_id: { [Op.in]: sequelize.literal(`(SELECT "id" FROM "job_vacancies" WHERE "department_id" = ${unit})`) } });
  }
  if (applied_from) and.push({ createdAt: { [Op.gte]: dayBoundary(applied_from, "applied_from", false) } });
  if (applied_to) and.push({ createdAt: { [Op.lt]: dayBoundary(applied_to, "applied_to", true) } });
  if (and.length) where[Op.and] = and;
  if (!isBlank(search)) {
    const term = `%${`${search}`.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where[Op.or] = [{ first_name: { [Op.iLike]: term } }, { last_name: { [Op.iLike]: term } }, { email: { [Op.iLike]: term } }];
  }
  return where;
}

// Sorts for the list; the id is always the last tiebreaker
const SORTS = {
  newest: [["createdAt", "DESC"]],
  oldest: [["createdAt", "ASC"]],
  name: [
    ["last_name", "ASC"],
    ["first_name", "ASC"],
  ],
  stage_changed: [[sequelize.literal('"stage_changed_at" DESC NULLS LAST')]],
  // Highest average evaluation score first; unevaluated last
  score: [
    [
      sequelize.literal(
        `(SELECT AVG("score") FROM "job_application_evaluations" WHERE "job_application_evaluations"."job_application_id" = "JobApplication"."id" AND "job_application_evaluations"."status" = 'submitted') DESC NULLS LAST`,
      ),
    ],
  ],
  // Best AI screening match first (helpers/aiScreening.js); unchecked last
  best_match: [
    [
      sequelize.literal(
        `(SELECT "score" FROM "job_application_screenings" WHERE "job_application_screenings"."job_application_id" = "JobApplication"."id" AND "job_application_screenings"."status" = 'done' ORDER BY "id" DESC LIMIT 1) DESC NULLS LAST`,
      ),
    ],
  ],
};

function applicationOrder(sort) {
  const key = sort || "newest";
  if (!SORTS[key]) throw new Error(`sort must be one of: ${Object.keys(SORTS).join(", ")}`);
  return [...SORTS[key], ["id", "DESC"]];
}

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

// Forward moves may skip stages, so screening is optional
const PIPELINE = ["submitted", "screening", "shortlisted", "interviewing", "offered", "hired"];
const TERMINAL = ["hired", "rejected", "withdrawn"];
// On hold: a side stage for good runners-up once a job is filled. No email.
const ON_HOLD_FROM = ["screening", "shortlisted", "interviewing"];
const ON_HOLD_TO = ["shortlisted", "rejected", "withdrawn"];

// An error message, or null when the move is allowed
function stageMoveError(from, to) {
  if (!JobApplication.STAGES.includes(to)) return `Stage must be one of: ${JobApplication.STAGES.join(", ")}`;
  if (from === to) return `Application is already ${to}`;
  if (from === "on_hold") return ON_HOLD_TO.includes(to) ? null : "This application is on hold. Move it back to shortlisted first";
  if (to === "on_hold") {
    return ON_HOLD_FROM.includes(from) ? null : "Only screening, shortlisted or interviewing applications can be put on hold";
  }
  if (TERMINAL.includes(from)) {
    return to === "shortlisted" ? null : `This application is ${from}. Move it back to shortlisted to reopen it`;
  }
  if (to === "rejected" || to === "withdrawn") return null;
  if (PIPELINE.indexOf(to) > PIPELINE.indexOf(from)) return null;
  return `Can't move an application from ${from} back to ${to}`;
}

// Moves an application and records it in its history, in one transaction
// (or `options.transaction`). Callers check stageMoveError first.
async function changeStage(application, toStage, userId, options = {}) {
  const fromStage = application.stage;
  const changedAt = new Date();
  const run = async (transaction) => {
    await application.update({ stage: toStage, stage_changed_at: changedAt, stage_changed_by: userId }, { transaction });
    await JobApplicationStageHistory.create(
      { job_application_id: application.id, from_stage: fromStage, to_stage: toStage, changed_by: userId, createdAt: changedAt, updatedAt: changedAt },
      { transaction },
    );
  };
  return options.transaction ? run(options.transaction) : sequelize.transaction(run);
}

// Starts an application's history
const firstHistory = (application, stage, userId, transaction) =>
  JobApplicationStageHistory.create({ job_application_id: application.id, from_stage: null, to_stage: stage, changed_by: userId }, { transaction });

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

const applicationUrl = (application) => webUrl(`/hiring/candidates/${application.id}`);

function sendApplicationReceived(company, application, vacancy) {
  sendQuietly(company, application.email, "jobApplicationReceived", { first_name: application.first_name, job_title: vacancy.title });
}

// To the hiring manager, else whoever created the opening
async function sendApplicationAlert(company, application, vacancy) {
  const to = (vacancy.hiring_manager_id && (await User.findByPk(vacancy.hiring_manager_id))) || (vacancy.created_by && (await User.findByPk(vacancy.created_by)));
  if (!to || to.status !== "active") return;
  sendQuietly(company, to.email, "jobApplicationAlert", {
    recipient: to.first_name,
    applicant: application.fullName(),
    job_title: vacancy.title,
    button: { label: "Review the application", url: applicationUrl(application) },
  });
}

const STAGE_EMAILS = { shortlisted: "jobApplicationShortlisted", interviewing: "jobApplicationInterview", rejected: "jobApplicationRejected" };

function sendStageEmail(company, application, vacancy) {
  const key = STAGE_EMAILS[application.stage];
  if (key) sendQuietly(company, application.email, key, { first_name: application.first_name, job_title: vacancy.title });
}

// A candidate's file, if it's one of theirs
const fileOf = (id) => (id ? File.findByPk(id) : null);

module.exports = {
  MAX_FILE_MB,
  isBlank,
  validateApplication,
  applicantParams,
  storeApplicationFiles,
  removeFiles,
  isRateLimited,
  recordApplication,
  resetRateLimits,
  applicationWhere,
  applicationOrder,
  SORTS,
  stageMoveError,
  changeStage,
  firstHistory,
  applicationUrl,
  sendApplicationReceived,
  sendApplicationAlert,
  sendStageEmail,
  fileOf,
};

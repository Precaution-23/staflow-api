const { models } = require("../../database/models");
const { sendQuietly, escapeHtml } = require("./email");

const { JobApplicationInterview, User } = models;
const { MODES } = JobApplicationInterview;

// Interviews (as in yep-api's helpers/jobInterview.js). Times are shown in
// the company's time zone.

const MIN_MINUTES = 15;
const MAX_MINUTES = 8 * 60;
const MAX_INTERVIEWERS = 10;
const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";

// A date must say which time zone it's in, or 14:00 could mean anyone's 14:00
const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/i;

const MODE_LABELS = { in_person: "In person", phone: "Phone call", video: "Video call" };

function parseDate(value) {
  const text = `${value ?? ""}`.trim();
  const date = new Date(text);
  if (!HAS_ZONE.test(text) || Number.isNaN(date.getTime())) {
    throw new Error("scheduled_at must be a date and time with a timezone, e.g. 2026-12-01T14:00:00Z");
  }
  return date;
}

// Merges the arguments over `current` (the saved interview, or {} for a new
// one) and checks the result. Returns the columns to save.
async function buildInterview(current, args) {
  const pick = (key) => (args[key] === undefined ? current[key] : args[key]);

  const scheduledAt = args.scheduled_at === undefined ? current.scheduled_at : parseDate(args.scheduled_at);
  if (!scheduledAt) throw new Error("scheduled_at is required");
  const timeChanged = !current.scheduled_at || scheduledAt.getTime() !== current.scheduled_at.getTime();
  if (timeChanged && scheduledAt.getTime() <= Date.now()) throw new Error("The interview must be in the future");

  const duration = pick("duration_minutes") ?? 60;
  if (!Number.isInteger(duration) || duration < MIN_MINUTES || duration > MAX_MINUTES) {
    throw new Error(`Duration must be a whole number of minutes from ${MIN_MINUTES} to ${MAX_MINUTES}`);
  }
  const mode = pick("mode");
  if (!MODES.includes(mode)) throw new Error(`Mode must be one of: ${MODES.join(", ")}`);

  const location = isBlank(pick("location")) ? null : `${pick("location")}`.trim();
  if (!location && mode !== "phone") {
    throw new Error(mode === "video" ? "Add the meeting link for a video interview" : "Add the address for an in-person interview");
  }
  if (location && location.length > 255) throw new Error("Location is too long");
  const instructions = isBlank(pick("instructions")) ? null : `${pick("instructions")}`.trim();

  const interviewerIds = [...new Set((pick("interviewer_ids") || []).map(Number))];
  if (interviewerIds.length > MAX_INTERVIEWERS) throw new Error(`Add up to ${MAX_INTERVIEWERS} interviewers`);
  if (args.interviewer_ids !== undefined) {
    for (const id of interviewerIds) {
      const user = Number.isInteger(id) ? await User.findByPk(id) : null;
      if (!user || user.status === "disabled") throw new Error(`Interviewer ${id} was not found`);
    }
  }
  return { scheduled_at: scheduledAt, duration_minutes: duration, mode, location, instructions, interviewer_ids: interviewerIds };
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

const formatWhen = (interview, timeZone) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
    timeZoneName: "short",
  }).format(interview.scheduled_at);

function detailsHtml(interview, timeZone) {
  const row = (label, value) => `<li><strong>${label}:</strong> ${escapeHtml(value)}</li>`;
  const rows = [row("Date and time", formatWhen(interview, timeZone)), row("Duration", `${interview.duration_minutes} minutes`), row("Format", MODE_LABELS[interview.mode])];
  if (interview.mode === "phone") rows.push(row("Phone", interview.location || "We will call you on the number you provided"));
  else rows.push(row(interview.mode === "video" ? "Meeting link" : "Location", interview.location));
  return `<ul>${rows.join("")}</ul>`;
}

const instructionsHtml = (interview) =>
  interview.instructions ? `<p>${escapeHtml(interview.instructions).replace(/\r?\n/g, "<br />")}</p>` : "";

const EMAILS = {
  scheduled: "jobApplicationInterviewScheduled",
  updated: "jobApplicationInterviewUpdated",
  cancelled: "jobApplicationInterviewCancelled",
};

// kind: scheduled | updated | cancelled
function sendInterviewEmail(company, kind, application, vacancy, interview) {
  const timeZone = company.timezone || "Africa/Accra";
  sendQuietly(company, application.email, EMAILS[kind], {
    first_name: application.first_name,
    job_title: vacancy.title,
    details_html: detailsHtml(interview, timeZone),
    instructions_html: instructionsHtml(interview),
  });
}

module.exports = { MODE_LABELS, buildInterview, sendInterviewEmail };

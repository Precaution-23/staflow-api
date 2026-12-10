const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const { sendQuietly, escapeHtml, webUrl } = require("./email");
const { MODE_LABELS } = require("./jobInterview");

const { JobApplication, JobApplicationInterview } = models;

// Interview panels (as in yep-api's helpers/jobPanel.js). StaFlow has no
// in-app notifications yet, so panel notices go by email.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHANNELS = ["email"];
const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";

// How far a time zone is ahead of UTC at `date`, in milliseconds
function zoneOffset(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(date.getTime() / 1000) * 1000;
}

// Midnight of a YYYY-MM-DD day in a time zone, as a Date
function zonedMidnight(text, timeZone) {
  const [y, m, d] = text.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  return new Date(guess.getTime() - zoneOffset(guess, timeZone));
}

// Today in a time zone, YYYY-MM-DD
const todayIn = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

// The start and end of a day in the company's time zone
function dayRange(date, timeZone) {
  const text = `${date ?? ""}`.trim();
  if (!DATE_RE.test(text) || !moment(text, "YYYY-MM-DD", true).isValid()) throw new Error("Date must be like 2026-12-03");
  const next = moment(text, "YYYY-MM-DD").add(1, "day").format("YYYY-MM-DD");
  return { start: zonedMidnight(text, timeZone), end: zonedMidnight(next, timeZone) };
}

// A time as HH:mm in a time zone
const timeIn = (date, timeZone) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);

// Scheduled interviews for a vacancy's candidates on one day, earliest first
async function sessionInterviews(vacancyId, date, timeZone) {
  const { start, end } = dayRange(date, timeZone);
  return JobApplicationInterview.findAll({
    where: { status: "scheduled", scheduled_at: { [Op.gte]: start, [Op.lt]: end } },
    include: [{ model: JobApplication, where: { job_vacancy_id: vacancyId }, required: true }],
    order: [["scheduled_at", "asc"], ["id", "asc"]],
  });
}

// Checks the details HR gives for a panel notice. Returns the columns to save.
function checkSession(args, timeZone) {
  dayRange(args.session_date, timeZone);
  if (`${args.session_date}`.trim() < todayIn(timeZone)) throw new Error("The interview date can't be in the past");
  if (!TIME_RE.test(`${args.start_time}`) || !TIME_RE.test(`${args.end_time}`)) throw new Error("Times must be like 10:00");
  if (args.end_time <= args.start_time) throw new Error("The end time must be after the start time");
  const location = isBlank(args.location) ? null : `${args.location}`.trim();
  if (location && location.length > 255) throw new Error("Location is too long");
  const channels = [...new Set(args.channels || [])];
  if (!channels.length) throw new Error("Choose how to tell the panel");
  const unknown = channels.find((c) => !CHANNELS.includes(c));
  if (unknown) throw new Error(`Unknown channel: ${unknown}`);
  return {
    session_date: `${args.session_date}`.trim(),
    start_time: args.start_time,
    end_time: args.end_time,
    location,
    note: isBlank(args.note) ? null : `${args.note}`.trim(),
    channels,
  };
}

const formatDay = (date) => moment(date, "YYYY-MM-DD").format("dddd D MMMM YYYY");

function candidatesHtml(interviews, timeZone) {
  if (!interviews.length) return "<p>The candidates for this session will be shared with you in StaFlow.</p>";
  const rows = interviews
    .map((i) => {
      const a = i.JobApplication;
      return `<li><strong>${timeIn(i.scheduled_at, timeZone)}</strong> – ${escapeHtml(`${a.first_name} ${a.last_name}`)} (${escapeHtml(
        MODE_LABELS[i.mode] || i.mode,
      )}, ${i.duration_minutes} minutes)</li>`;
    })
    .join("");
  return `<p>Candidates scheduled that day:</p><ul>${rows}</ul>`;
}

function sendPanelEmail(company, member, vacancy, session, interviews) {
  const timeZone = company.timezone || "Africa/Accra";
  const details = [
    `<li><strong>Date:</strong> ${escapeHtml(formatDay(session.session_date))}</li>`,
    `<li><strong>Time:</strong> ${escapeHtml(session.start_time)} – ${escapeHtml(session.end_time)}</li>`,
  ];
  if (session.location) details.push(`<li><strong>Location:</strong> ${escapeHtml(session.location)}</li>`);
  sendQuietly(company, member.email, "jobPanelInvite", {
    first_name: member.first_name,
    job_title: vacancy.title,
    day: formatDay(session.session_date),
    details_html: `<ul>${details.join("")}</ul>`,
    note_html: session.note ? `<p>${escapeHtml(session.note).replace(/\r?\n/g, "<br />")}</p>` : "",
    candidates_html: candidatesHtml(interviews, timeZone),
    button: { label: "See the candidates", url: webUrl(`/hiring/candidates?vacancy=${vacancy.id}`) },
  });
}

module.exports = { CHANNELS, dayRange, sessionInterviews, checkSession, sendPanelEmail };

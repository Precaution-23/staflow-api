const { models } = require("../../database/models");
const storage = require("../utils/storage");
const { storeDocument, checkDocument } = require("./files");
const { sendQuietly, escapeHtml } = require("./email");
const RequestError = require("../utils/RequestError");

const { File } = models;

// Offers (as in yep-api's helpers/jobOffer.js)

const MAX_SALARY = 9999999999.99;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const today = () => new Date().toISOString().substring(0, 10);

function parseStartDate(value) {
  const text = `${value ?? ""}`.trim();
  if (!DATE_RE.test(text) || Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) {
    throw new Error("start_date must be a date like 2027-01-31");
  }
  return text;
}

// Merges the arguments over `current` (the saved offer, or {} for a new
// one) and checks the result. Returns the columns to save.
function buildOffer(current, args, defaultCurrency = "GHS") {
  const pick = (key) => (args[key] === undefined ? current[key] : args[key]);
  const amount = Number(pick("salary_amount"));
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_SALARY) throw new Error("Salary must be greater than zero");
  const currency = `${pick("salary_currency") || defaultCurrency}`.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter code, e.g. GHS");
  const startDate = parseStartDate(pick("start_date"));
  if (startDate !== current.start_date && startDate < today()) throw new Error("The start date can't be in the past");
  const message = isBlank(pick("message")) ? null : `${pick("message")}`.trim();
  return { salary_amount: Math.round(amount * 100) / 100, salary_currency: currency, start_date: startDate, message };
}

// The letter's three fields go together. Saves and returns the file, or
// null when none was sent.
async function storeLetter(args, uploadedBy) {
  const fields = ["letter_file_name", "letter_file_type", "letter_data"];
  const sent = fields.filter((f) => !isBlank(args[f])).length;
  if (sent === 0) return null;
  if (sent < fields.length) throw new Error("Offer letter upload is incomplete. Attach the file again");
  const input = { file_name: args.letter_file_name, file_type: args.letter_file_type, data: args.letter_data };
  const errors = checkDocument("hiring", input, { field: "letter", label: "Offer letter" });
  if (errors.length) throw new RequestError(errors);
  return storeDocument("hiring", input, { field: "letter", label: "Offer letter", uploadedBy });
}

const formatMoney = (offer) =>
  `${offer.salary_currency} ${Number(offer.salary_amount).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatDate = (dateOnly) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${dateOnly}T00:00:00Z`),
  );

// The letter's bytes, read before the offer is marked sent so a missing file
// stops the send
async function readLetter(offer) {
  const file = offer.letter_file_id ? await File.findByPk(offer.letter_file_id) : null;
  if (!file) throw new Error("Upload the offer letter before sending the offer");
  return { file, content: await storage.read(file.bucket, file.path) };
}

function sendOfferEmail(company, application, vacancy, offer, letter) {
  const row = (label, value) => `<li><strong>${label}:</strong> ${escapeHtml(value)}</li>`;
  sendQuietly(company, application.email, "jobApplicationOffer", {
    first_name: application.first_name,
    job_title: vacancy.title,
    details_html: `<ul>${row("Position", vacancy.title)}${row("Salary", formatMoney(offer))}${row("Start date", formatDate(offer.start_date))}</ul>`,
    message_html: offer.message ? `<p>${escapeHtml(offer.message).replace(/\r?\n/g, "<br />")}</p>` : "",
    attachments: [{ filename: letter.file.original_name, content: letter.content, contentType: letter.file.content_type }],
  });
}

module.exports = { buildOffer, storeLetter, readLetter, sendOfferEmail };

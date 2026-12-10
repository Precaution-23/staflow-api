const moment = require("moment");
const { JobVacancyQuestion } = require("../../database/models").models;

const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";

// HR's extra questions on a job's apply form, and candidates' answers
// (copied from yep-api's helpers/jobQuestions.js).

const { TYPES, CHOICE_TYPES } = JobVacancyQuestion;
const MAX_QUESTIONS = 20;
const MAX_OPTIONS = 20;
const MAX_SHORT = 500;
const MAX_LONG = 5000;

const TYPE_LABELS = {
  short_text: "Short answer",
  long_text: "Long answer",
  yes_no: "Yes / no",
  single_choice: "Pick one",
  multiple_choice: "Pick several",
  number: "Number",
  date: "Date",
};

// The job's questions on the apply form, in order (archived ones left out)
const activeQuestions = (vacancyId) =>
  JobVacancyQuestion.findAll({
    where: { job_vacancy_id: vacancyId, archived_at: null },
    order: [
      ["position", "asc"],
      ["id", "asc"],
    ],
  });

// ---------------------------------------------------------------------------
// Questions (HR)
// ---------------------------------------------------------------------------

// Checks HR's list of questions for a job. `current` holds the job's saved
// questions; `hasApplications` whether anyone has applied yet. Once people
// have applied, HR can reword questions and add optional ones, but can't add
// a required question, make one required, or change a question's type (the
// earlier candidates couldn't have answered it that way).
function checkQuestions(input, current, hasApplications) {
  if (input.length > MAX_QUESTIONS) throw new Error(`Add up to ${MAX_QUESTIONS} questions`);
  const byId = new Map(current.map((q) => [String(q.id), q]));

  return input.map((q, i) => {
    const n = `Question ${i + 1}`;
    const label = `${q.label ?? ""}`.trim();
    if (!label) throw new Error(`${n} needs a question`);
    if (label.length > 500) throw new Error(`${n} is too long`);
    if (!TYPES.includes(q.type)) throw new Error(`${n}: type must be one of ${TYPES.join(", ")}`);

    let options = [];
    if (CHOICE_TYPES.includes(q.type)) {
      options = [...new Set((q.options || []).map((o) => `${o ?? ""}`.trim()).filter(Boolean))];
      if (options.length < 2) throw new Error(`${n} needs at least two choices`);
      if (options.length > MAX_OPTIONS) throw new Error(`${n}: add up to ${MAX_OPTIONS} choices`);
      if (options.some((o) => o.length > 200)) throw new Error(`${n}: a choice is too long`);
    }

    const saved = q.id ? byId.get(String(q.id)) : null;
    if (q.id && !saved) throw new Error(`${n} was not found on this job`);
    const required = !!q.required;

    if (hasApplications) {
      if (!saved && required) {
        throw new Error(
          `"${label}" can't be required: people have already applied without answering it. Add it as optional`
        );
      }
      if (saved && required && !saved.required) {
        throw new Error(`"${label}" can't be made required now that people have applied`);
      }
      if (saved && saved.type !== q.type) {
        throw new Error(`"${label}" can't change type now that people have applied`);
      }
    }

    return {
      id: saved ? saved.id : null,
      label,
      help_text: isBlank(q.help_text) ? null : `${q.help_text}`.trim(),
      type: q.type,
      options,
      required,
      position: i,
    };
  });
}

// ---------------------------------------------------------------------------
// Answers (candidates)
// ---------------------------------------------------------------------------

// Checks answers against the job's questions. Input is
// [{ question_id, value, values }]: `values` for multiple_choice, `value`
// (a string) for everything else. Returns rows to save. With
// `enforceRequired` false (HR adding a candidate by hand) required
// questions may be left blank.
function checkAnswers(questions, input = [], { enforceRequired = true } = {}) {
  const given = new Map((input || []).map((a) => [String(a.question_id), a]));
  for (const id of given.keys()) {
    if (!questions.some((q) => String(q.id) === id)) {
      throw new Error("An answer was given for a question that isn't on this job");
    }
  }

  const rows = [];
  for (const q of questions) {
    const a = given.get(String(q.id));
    const text = a && !isBlank(a.value) ? `${a.value}`.trim() : "";
    const list = a && Array.isArray(a.values) ? a.values.map((v) => `${v}`.trim()).filter(Boolean) : [];
    const empty = q.type === "multiple_choice" ? !list.length : !text;
    const fail = (msg) => {
      throw new Error(`"${q.label}": ${msg}`);
    };

    if (empty) {
      if (q.required && enforceRequired) fail("this question is required");
      continue;
    }

    let value;
    switch (q.type) {
      case "short_text":
        if (text.length > MAX_SHORT) fail(`keep it under ${MAX_SHORT} characters`);
        value = text;
        break;
      case "long_text":
        if (text.length > MAX_LONG) fail(`keep it under ${MAX_LONG} characters`);
        value = text;
        break;
      case "yes_no":
        if (!["yes", "no"].includes(text.toLowerCase())) fail("answer yes or no");
        value = text.toLowerCase() === "yes";
        break;
      case "single_choice":
        if (!q.options.includes(text)) fail("pick one of the choices");
        value = text;
        break;
      case "multiple_choice": {
        const unique = [...new Set(list)];
        if (unique.some((v) => !q.options.includes(v))) fail("pick from the choices");
        value = unique;
        break;
      }
      case "number": {
        const num = Number(text);
        if (!Number.isFinite(num)) fail("enter a number");
        value = num;
        break;
      }
      case "date":
        if (!moment(text, "YYYY-MM-DD", true).isValid()) fail("enter a date like 2026-01-31");
        value = text;
        break;
      default:
        fail("unknown question type");
    }

    rows.push({
      job_vacancy_question_id: q.id,
      label: q.label,
      type: q.type,
      position: q.position,
      value,
    });
  }
  return rows;
}

// An answer as text for HR, e.g. "Yes", "Python, Go", "31 Jan 2026"
function answerText(answer) {
  const v = answer.value;
  if (v === null || v === undefined) return "";
  switch (answer.type) {
    case "yes_no":
      return v ? "Yes" : "No";
    case "multiple_choice":
      return Array.isArray(v) ? v.join(", ") : `${v}`;
    case "date":
      return moment(v, "YYYY-MM-DD").format("D MMM YYYY");
    default:
      return `${v}`;
  }
}

module.exports = {
  TYPES,
  CHOICE_TYPES,
  TYPE_LABELS,
  MAX_QUESTIONS,
  activeQuestions,
  checkQuestions,
  checkAnswers,
  answerText,
};

const { EvaluationForm, EvaluationFormCriterion } = require("../../database/models").models;

const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";

// Interview evaluations (copied from yep-api's helpers/evaluation.js). HR's forms hold weighted criteria; the scale is the
// same for every form (from HR's sheet). Recommendations are written freely.

const SCALE = [
  { value: 5, label: "Excellent", description: "Exceeds the requirement" },
  { value: 4, label: "Very good", description: "Meets all the requirements" },
  { value: 3, label: "Good", description: "Meets most of the requirements" },
  { value: 2, label: "Fair", description: "Meets some of the requirements" },
  { value: 1, label: "Poor", description: "Does not meet the requirement" },
];
const MAX_SCORE = 5;

const MAX_RECOMMENDATION_LENGTH = 2000;

const MAX_CRITERIA = 15;

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

// Checks a form's name and criteria. Returns cleaned values.
function checkForm(args) {
  const name = `${args.name ?? ""}`.trim();
  if (!name) throw new Error("Give the form a name");
  if (name.length > 120) throw new Error("The name is too long");

  const criteria = (args.criteria || []).map((c, i) => {
    const title = `${c.title ?? ""}`.trim();
    if (!title) throw new Error(`Criterion ${i + 1} needs a title`);
    if (title.length > 200) throw new Error(`Criterion ${i + 1}'s title is too long`);
    const weight = Number(c.weight);
    if (!Number.isInteger(weight) || weight < 1 || weight > 100) {
      throw new Error(`"${title}" needs a weight from 1 to 100`);
    }
    return {
      title,
      guidance: isBlank(c.guidance) ? null : `${c.guidance}`.trim(),
      weight,
      position: i,
    };
  });

  if (!criteria.length) throw new Error("Add at least one criterion");
  if (criteria.length > MAX_CRITERIA) throw new Error(`Add up to ${MAX_CRITERIA} criteria`);
  const total = criteria.reduce((sum, c) => sum + c.weight, 0);
  if (total !== 100) throw new Error(`The weights must add up to 100% (they add up to ${total}%)`);

  return {
    name,
    description: isBlank(args.description) ? null : `${args.description}`.trim(),
    criteria,
  };
}

// The form a job's evaluations use: the job's own form, else the default.
async function formForVacancy(vacancy) {
  if (vacancy.evaluation_form_id) {
    const form = await EvaluationForm.findByPk(vacancy.evaluation_form_id);
    if (form) return form;
  }
  return EvaluationForm.findDefault();
}

// ---------------------------------------------------------------------------
// Evaluations
// ---------------------------------------------------------------------------

// Copy of a form's criteria for a new evaluation, with no scores yet
async function snapshotCriteria(form) {
  const criteria = await form.orderedCriteria();
  return criteria.map((c) => ({
    criterion_id: c.id,
    title: c.title,
    guidance: c.guidance,
    weight: c.weight,
    score: null,
  }));
}

// Applies [{ criterion_id, score }] to an evaluation's criteria. Scores are
// whole numbers 1–5, or null to clear one.
function applyScores(criteria, scores = []) {
  const byId = new Map(scores.map((s) => [String(s.criterion_id), s.score]));
  for (const id of byId.keys()) {
    if (!criteria.some((c) => String(c.criterion_id) === id)) {
      throw new Error("A score was given for a criterion that isn't on this form");
    }
  }
  return criteria.map((c) => {
    if (!byId.has(String(c.criterion_id))) return c;
    const score = byId.get(String(c.criterion_id));
    if (score === null || score === undefined) return { ...c, score: null };
    if (!Number.isInteger(score) || score < 1 || score > MAX_SCORE) {
      throw new Error(`Scores must be whole numbers from 1 to ${MAX_SCORE}`);
    }
    return { ...c, score };
  });
}

// Weighted score in percent, e.g. scores 4, 5, 3 with weights 20, 70, 10 give
// (4×20 + 5×70 + 3×10) / 5 = 92. Null until every criterion is scored.
function weightedScore(criteria) {
  if (!criteria.length || criteria.some((c) => !c.score)) return null;
  const totalWeight = criteria.reduce((sum, c) => sum + c.weight, 0);
  const points = criteria.reduce((sum, c) => sum + c.score * c.weight, 0);
  return Math.round(((points / MAX_SCORE) * (100 / totalWeight)) * 100) / 100;
}

// Summary of submitted evaluations for HR: average score, average per
// criterion (matched by title, so different forms still line up where they
// share criteria).
function summarise(evaluations) {
  const submitted = evaluations.filter((e) => e.status === "submitted");
  const scores = submitted.map((e) => Number(e.score)).filter((n) => !Number.isNaN(n));
  const round1 = (n) => Math.round(n * 10) / 10;

  const criteria = new Map();
  submitted.forEach((e) =>
    e.criteria.forEach((c) => {
      if (!c.score) return;
      const entry = criteria.get(c.title) || { title: c.title, weight: c.weight, total: 0, count: 0 };
      entry.total += c.score;
      entry.count += 1;
      criteria.set(c.title, entry);
    })
  );

  return {
    count: submitted.length,
    average_score: scores.length ? round1(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    criteria: [...criteria.values()].map((c) => ({
      title: c.title,
      weight: c.weight,
      average: round1(c.total / c.count),
      count: c.count,
    })),
  };
}

// A job's chosen form: null (use the default), or a form that isn't archived
async function checkEvaluationForm(id) {
  if (id === null || id === undefined || id === "") return null;
  const form = await EvaluationForm.findByPk(id);
  if (!form || form.archived_at) throw new Error("Evaluation form not found");
  return form.id;
}

// Every company starts with this form, from yep's HR evaluation sheet (the
// hiring migration gave it to companies that already existed)
const DEFAULT_FORM = {
  name: "Standard interview evaluation",
  description: "Personality, knowledge and skills, and cultural fit",
  criteria: [
    { title: "Personality competency", guidance: "Consider the candidate's personality, professional appearance, confidence, attitude, etc.", weight: 20 },
    {
      title: "Knowledge, skills & relevant qualification",
      guidance: "Knowledge of the role and ability to perform based on education and hands-on experience.",
      weight: 70,
    },
    { title: "Adaptability & cultural fit", guidance: "Consider the candidate's ability to align with the company's values.", weight: 10 },
  ],
};

// Gives a new company the default form, inside its sign-up transaction
async function createDefaultForm(companyId, transaction) {
  const form = await EvaluationForm.create(
    { company_id: companyId, name: DEFAULT_FORM.name, description: DEFAULT_FORM.description, is_default: true },
    { transaction },
  );
  await EvaluationFormCriterion.bulkCreate(
    DEFAULT_FORM.criteria.map((c, position) => ({ ...c, company_id: companyId, evaluation_form_id: form.id, position })),
    { transaction },
  );
  return form;
}

module.exports = {
  DEFAULT_FORM,
  createDefaultForm,
  SCALE,
  MAX_SCORE,
  MAX_RECOMMENDATION_LENGTH,
  checkForm,
  checkEvaluationForm,
  formForVacancy,
  snapshotCriteria,
  applyScores,
  weightedScore,
  summarise,
};

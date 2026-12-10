const { Op } = require("sequelize");
const { models } = require("../../database/models");

const { JobVacancy } = models;

// Who can see what in hiring (as in yep-api).
//
// HR (hiring.manage) sees everything. A job's interview panel members
// (job_vacancies.panel_member_ids) see that job and its candidates while
// they're being considered: shortlisted, interviewing and offered. Not
// before (HR isn't considering them yet) and not once hired (the candidate
// is then an employee). The panel still sees how many were hired, not who.
// Panel members can view candidates, open CVs and cover letters, read and
// add notes, and evaluate interviews. Moving stages, interviews and offers
// stay with HR.

const PANEL_STAGES = ["shortlisted", "interviewing", "offered"];
const NO_ACCESS = "You don't have access to this candidate";

// The signed-in caller, with isHR
async function who(context) {
  const ctx = await context();
  return { ctx, user: ctx.user, isHR: ctx.can("hiring.manage") };
}

// Throws unless the caller can manage hiring
async function needHR(context, doing) {
  const w = await who(context);
  if (!w.isHR) throw new Error(`Only HR can ${doing}`);
  return w;
}

// Ids of the vacancies the user is on the panel for
async function panelVacancyIds(userId) {
  const vacancies = await JobVacancy.findAll({
    attributes: ["id"],
    where: { panel_member_ids: { [Op.contains]: [Number(userId)] } },
  });
  return vacancies.map((v) => v.id);
}

// Whether a panel member may see this application. HR is checked separately.
async function panelCanSee(application, userId) {
  if (!PANEL_STAGES.includes(application.stage)) return false;
  const vacancy = await JobVacancy.findByPk(application.job_vacancy_id, { attributes: ["id", "panel_member_ids"] });
  return !!vacancy && vacancy.isPanelMember(userId);
}

// Throws unless the caller is HR or on the panel for this application's job
// (and the application is in a stage the panel sees). Returns who().
async function assertCanViewApplication(context, application) {
  const w = await who(context);
  if (w.isHR) return w;
  if (!(await panelCanSee(application, w.user.id))) throw new Error(NO_ACCESS);
  return w;
}

// Extra where-clause for application lists. HR gets none; panel members are
// limited to their vacancies and the stages they see; anyone else gets an
// error. `requestedStage` is the list's stage filter, if any.
async function applicationScope(context, requestedStage) {
  const w = await who(context);
  if (w.isHR) return { ...w, where: {} };
  const vacancyIds = await panelVacancyIds(w.user.id);
  if (!vacancyIds.length) throw new Error("Only HR and interview panel members can view job applications");
  const stages = requestedStage && requestedStage !== "all" ? PANEL_STAGES.filter((s) => s === requestedStage) : PANEL_STAGES;
  return { ...w, vacancyIds, where: { job_vacancy_id: { [Op.in]: vacancyIds }, stage: { [Op.in]: stages } } };
}

// Which evaluations a user may see. HR: everyone's submitted ones plus their
// own drafts. Anyone else (panel members): only their own, so each person's
// judgement stays independent.
async function visibleEvaluations(context) {
  const { user, isHR } = await who(context);
  const mine = { evaluator_id: Number(user.id) };
  return isHR ? { [Op.or]: [{ status: "submitted" }, mine] } : mine;
}

module.exports = {
  PANEL_STAGES,
  who,
  needHR,
  panelVacancyIds,
  panelCanSee,
  assertCanViewApplication,
  applicationScope,
  visibleEvaluations,
};

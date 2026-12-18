const { GraphQLNonNull, GraphQLID, GraphQLInt } = require("graphql");
const { Op } = require("sequelize");
const { models } = require("../../../../database/models");
const { needHR } = require("../../../helpers/hiringAccess");
const aiScreening = require("../../../helpers/aiScreening");

const { Company, JobApplication, JobApplicationScreening, JobVacancy } = models;

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description:
    "Checks, in the background, every candidate for this job who hasn't been checked yet (or whose check failed or was paused), " +
    "leaving out hired, rejected and withdrawn ones. Returns how many it will check. HR only",
  args: { job_vacancy_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "run AI screening");
    const company = await Company.findByPk(user.company_id);
    if (!company.ai_screening_enabled) throw new Error("Turn on AI screening in Settings → Hiring first");
    const vacancy = await JobVacancy.findByPk(args.job_vacancy_id);
    if (!vacancy) throw new Error("Job opening not found");

    const applications = await JobApplication.findAll({
      attributes: ["id"],
      where: { job_vacancy_id: vacancy.id, stage: { [Op.notIn]: ["hired", "rejected", "withdrawn"] } },
      order: [["createdAt", "ASC"]],
    });
    const checked = await JobApplicationScreening.findAll({
      attributes: ["job_application_id"],
      where: { job_application_id: applications.map((a) => a.id), status: { [Op.in]: ["running", "done"] } },
    });
    const done = new Set(checked.map((s) => s.job_application_id));
    const ids = applications.map((a) => a.id).filter((id) => !done.has(id));
    if (!ids.length) return 0;
    const left = Math.max(0, (await aiScreening.settings(company.id)).monthly_limit - (await aiScreening.usedThisMonth(company.id)));
    if (!left) throw new Error("This month's AI checks are used up. They start again on the 1st");
    return aiScreening.screenLater(ids.slice(0, left), company.id, { requestedBy: user.id });
  },
};

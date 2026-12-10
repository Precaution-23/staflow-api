const { GraphQLNonNull, GraphQLList, GraphQLID } = require("graphql");
const { models } = require("../../../../database/models");
const { JobVacancyEvaluationsType } = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { summarise } = require("../../../helpers/evaluation");

const { JobVacancy, JobApplication, JobApplicationEvaluation } = models;

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(JobVacancyEvaluationsType))),
  description: "Candidates with at least one submitted evaluation for a job, highest average score first: HR's side-by-side comparison. HR only",
  args: { job_vacancy_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    await needHR(context, "compare evaluations");
    const vacancy = await JobVacancy.findByPk(args.job_vacancy_id);
    if (!vacancy) throw new Error("Job vacancy not found");
    const evaluations = await JobApplicationEvaluation.findAll({
      where: { status: "submitted" },
      include: [{ model: JobApplication, where: { job_vacancy_id: vacancy.id }, required: true }],
      order: [["submitted_at", "asc"], ["id", "asc"]],
    });
    const byApplication = new Map();
    evaluations.forEach((e) => {
      const row = byApplication.get(e.job_application_id) || { application: e.JobApplication, evaluations: [] };
      row.evaluations.push(e);
      byApplication.set(e.job_application_id, row);
    });
    return [...byApplication.values()]
      .map((r) => ({ ...r, summary: summarise(r.evaluations) }))
      .sort((a, b) => (b.summary.average_score ?? -1) - (a.summary.average_score ?? -1));
  },
};

const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { stageMoveError, changeStage, sendStageEmail } = require("../../../helpers/jobApplication");

const { JobApplication, JobVacancy } = models;
const MAX_BULK = 100;

module.exports = {
  type: T.BulkResultType,
  description: "Move several applications to one stage. Ones that can't move are skipped, with the reason",
  args: {
    ids: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLID))) },
    stage: { type: new GraphQLNonNull(GraphQLString), description: JobApplication.STAGES.join(" | ") },
    notify_applicant: { type: GraphQLBoolean, defaultValue: true },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "update job applications");
    const ids = [...new Set(args.ids.map(String))];
    if (!ids.length) throw new Error("Select at least one application");
    if (ids.length > MAX_BULK) throw new Error(`You can update up to ${MAX_BULK} applications at a time`);
    if (!JobApplication.STAGES.includes(args.stage)) throw new Error(`Stage must be one of: ${JobApplication.STAGES.join(", ")}`);
    const found = await JobApplication.findAll({ where: { id: ids } });
    const byId = new Map(found.map((x) => [String(x.id), x]));
    const updated = [];
    const skipped = [];
    for (const id of ids) {
      const application = byId.get(id);
      if (!application) {
        skipped.push({ id, reason: "Job application not found" });
        continue;
      }
      const moveError = stageMoveError(application.stage, args.stage);
      if (moveError) {
        skipped.push({ id, reason: moveError });
        continue;
      }
      try {
        await changeStage(application, args.stage, user.id);
        updated.push(application);
      } catch (error) {
        console.error("Bulk stage update failed for", id, error);
        skipped.push({ id, reason: "Could not update this application" });
      }
    }
    if (args.notify_applicant !== false && updated.length) {
      const vacancies = new Map((await JobVacancy.findAll({ where: { id: [...new Set(updated.map((x) => x.job_vacancy_id))] } })).map((v) => [v.id, v]));
      updated.forEach((application) => sendStageEmail(ctx.company, application, vacancies.get(application.job_vacancy_id)));
    }
    return { updated, skipped };
  },
};

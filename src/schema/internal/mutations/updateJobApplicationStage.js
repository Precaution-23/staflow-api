const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { stageMoveError, changeStage, sendStageEmail } = require("../../../helpers/jobApplication");

module.exports = {
  type: T.JobApplicationType,
  description: "Move an application to another stage. The candidate is emailed when shortlisted, invited to interview or turned down, unless notify_applicant is false",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    stage: { type: new GraphQLNonNull(GraphQLString), description: models.JobApplication.STAGES.join(" | ") },
    notify_applicant: { type: GraphQLBoolean, defaultValue: true },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "update job applications");
    const application = await models.JobApplication.findByPk(args.id);
    if (!application) throw new Error("Job application not found");
    const moveError = stageMoveError(application.stage, args.stage);
    if (moveError) throw new Error(moveError);
    await changeStage(application, args.stage, user.id);
    if (args.notify_applicant !== false) sendStageEmail(ctx.company, application, await application.getJobVacancy());
    return application;
  },
};

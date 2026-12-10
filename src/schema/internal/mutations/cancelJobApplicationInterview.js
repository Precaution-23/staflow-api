const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { sendInterviewEmail } = require("../../../helpers/jobInterview");

const { JobApplication, JobApplicationInterview } = models;

module.exports = {
  type: T.JobApplicationType,
  description: "Cancel a scheduled interview and email the candidate unless notify_applicant is false. The application's stage is left as it is. Returns the application",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, notify_applicant: { type: GraphQLBoolean, defaultValue: true } },
  async resolve(_, args, context) {
    const { ctx } = await needHR(context, "change interviews");
    const interview = await JobApplicationInterview.findByPk(args.id);
    if (!interview) throw new Error("Interview not found");
    if (interview.status !== "scheduled") throw new Error(`This interview is already ${interview.status}`);
    await interview.update({ status: "cancelled" });
    const application = await JobApplication.findByPk(interview.job_application_id);
    if (args.notify_applicant !== false) sendInterviewEmail(ctx.company, "cancelled", application, await application.getJobVacancy(), interview);
    return application;
  },
};

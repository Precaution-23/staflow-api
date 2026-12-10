const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");

const { JobApplication, JobApplicationInterview } = models;

module.exports = {
  type: T.JobApplicationType,
  description: "Record the result of an interview: feedback and an outcome. The candidate isn't emailed and the application's stage is left as it is. Returns the application",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    feedback: { type: new GraphQLNonNull(GraphQLString) },
    outcome: { type: new GraphQLNonNull(GraphQLString), description: JobApplicationInterview.OUTCOMES.join(" | ") },
  },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "record interview feedback");
    if (!JobApplicationInterview.OUTCOMES.includes(args.outcome)) throw new Error(`Outcome must be one of: ${JobApplicationInterview.OUTCOMES.join(", ")}`);
    const feedback = `${args.feedback}`.trim();
    if (!feedback) throw new Error("Feedback cannot be empty");
    const interview = await JobApplicationInterview.findByPk(args.id);
    if (!interview) throw new Error("Interview not found");
    if (interview.status !== "scheduled") throw new Error(`This interview is already ${interview.status}`);
    await interview.update({ status: "completed", feedback, outcome: args.outcome, completed_by: user.id, completed_at: new Date() });
    return JobApplication.findByPk(interview.job_application_id);
  },
};

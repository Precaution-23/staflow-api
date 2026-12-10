const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { stageMoveError, changeStage } = require("../../../helpers/jobApplication");
const { buildInterview, sendInterviewEmail } = require("../../../helpers/jobInterview");

const { JobApplication, JobApplicationInterview } = models;

module.exports = {
  type: T.JobApplicationType,
  description:
    "Schedule an interview. Moves the application to interviewing (recorded in its history) and emails the candidate the details unless notify_applicant is false. Returns the application",
  args: {
    job_application_id: { type: new GraphQLNonNull(GraphQLID) },
    scheduled_at: { type: new GraphQLNonNull(GraphQLString), description: "Date and time with a timezone, e.g. 2026-12-01T14:00:00Z" },
    duration_minutes: { type: GraphQLInt, description: "15 to 480. Defaults to 60" },
    mode: { type: new GraphQLNonNull(GraphQLString), description: JobApplicationInterview.MODES.join(" | ") },
    location: { type: GraphQLString, description: "Address for in_person, meeting link for video (both required), phone number for phone (optional)" },
    instructions: { type: GraphQLString, description: "Note shown to the candidate in the invitation" },
    interviewer_ids: { type: new GraphQLList(new GraphQLNonNull(GraphQLID)), description: "The people interviewing" },
    notify_applicant: { type: GraphQLBoolean, defaultValue: true },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "schedule interviews");
    const application = await JobApplication.findByPk(args.job_application_id);
    if (!application) throw new Error("Job application not found");
    const moves = application.stage !== "interviewing";
    if (moves) {
      const moveError = stageMoveError(application.stage, "interviewing");
      if (moveError) throw new Error(`Can't schedule an interview. ${moveError}`);
    }
    const columns = await buildInterview({}, { ...args, interviewer_ids: (args.interviewer_ids || []).map(Number) });
    const interview = await sequelize.transaction(async (transaction) => {
      if (moves) await changeStage(application, "interviewing", user.id, { transaction });
      return JobApplicationInterview.create({ ...columns, job_application_id: application.id, scheduled_by: user.id }, { transaction });
    });
    if (args.notify_applicant !== false) sendInterviewEmail(ctx.company, "scheduled", application, await application.getJobVacancy(), interview);
    return application;
  },
};

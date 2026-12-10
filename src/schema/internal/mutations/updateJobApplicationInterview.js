const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { buildInterview, sendInterviewEmail } = require("../../../helpers/jobInterview");

const { JobApplication, JobApplicationInterview } = models;

// Details the candidate sees. Changing only interviewers doesn't warrant an email.
const CANDIDATE_FIELDS = ["scheduled_at", "duration_minutes", "mode", "location", "instructions"];
const same = (a, b) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

module.exports = {
  type: T.JobApplicationType,
  description:
    "Change a scheduled interview (reschedule, new place, different interviewers). Send only what changes. If anything the candidate sees changes, they are emailed the new details unless notify_applicant is false. Returns the application",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    scheduled_at: { type: GraphQLString },
    duration_minutes: { type: GraphQLInt },
    mode: { type: GraphQLString, description: JobApplicationInterview.MODES.join(" | ") },
    location: { type: GraphQLString },
    instructions: { type: GraphQLString },
    interviewer_ids: { type: new GraphQLList(new GraphQLNonNull(GraphQLID)) },
    notify_applicant: { type: GraphQLBoolean, defaultValue: true },
  },
  async resolve(_, args, context) {
    const { ctx } = await needHR(context, "change interviews");
    const interview = await JobApplicationInterview.findByPk(args.id);
    if (!interview) throw new Error("Interview not found");
    if (interview.status !== "scheduled") throw new Error(`This interview is ${interview.status} and can't be changed`);
    const changes = { ...args };
    if (args.interviewer_ids) changes.interviewer_ids = args.interviewer_ids.map(Number);
    const columns = await buildInterview(interview, changes);
    const candidateChanged = CANDIDATE_FIELDS.some((f) => !same(columns[f], interview[f]));
    await interview.update(columns);
    const application = await JobApplication.findByPk(interview.job_application_id);
    if (candidateChanged && args.notify_applicant !== false) {
      sendInterviewEmail(ctx.company, "updated", application, await application.getJobVacancy(), interview);
    }
    return application;
  },
};

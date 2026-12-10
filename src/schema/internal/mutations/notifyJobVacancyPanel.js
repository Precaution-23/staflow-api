const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { checkSession, sessionInterviews, sendPanelEmail } = require("../../../helpers/jobPanel");

module.exports = {
  type: T.JobVacancyPanelNoticeType,
  description:
    "Tell a vacancy's interview panel about an interview session by email: the day, the time window, and the candidates with an interview that day. Returns the saved notice",
  args: {
    job_vacancy_id: { type: new GraphQLNonNull(GraphQLID) },
    session_date: { type: new GraphQLNonNull(GraphQLString), description: "YYYY-MM-DD" },
    start_time: { type: new GraphQLNonNull(GraphQLString), description: "HH:MM" },
    end_time: { type: new GraphQLNonNull(GraphQLString), description: "HH:MM" },
    location: { type: GraphQLString, description: "Room, address or meeting link" },
    note: { type: GraphQLString },
    channels: { type: new GraphQLList(new GraphQLNonNull(GraphQLString)), description: "email (the default)" },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "notify the interview panel");
    const vacancy = await models.JobVacancy.findByPk(args.job_vacancy_id);
    if (!vacancy) throw new Error("Job vacancy not found");
    if (!vacancy.panel_member_ids?.length) throw new Error("Add panel members to this job opening first");
    const timeZone = ctx.company.timezone || "Africa/Accra";
    const session = checkSession({ ...args, channels: args.channels?.length ? args.channels : ["email"] }, timeZone);
    const interviews = await sessionInterviews(vacancy.id, session.session_date, timeZone);
    const members = await models.User.findAll({ where: { id: vacancy.panel_member_ids } });
    if (!members.length) throw new Error("None of the panel members could be found");
    const notice = await models.JobVacancyPanelNotice.create({
      ...session,
      job_vacancy_id: vacancy.id,
      recipient_ids: members.map((m) => m.id),
      job_application_ids: [...new Set(interviews.map((i) => i.job_application_id))],
      sent_by: user.id,
    });
    members.filter((m) => m.email).forEach((m) => sendPanelEmail(ctx.company, m, vacancy, session, interviews));
    return notice;
  },
};

const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { checkPanel } = require("../../../helpers/jobVacancy");

module.exports = {
  type: T.JobVacancyType,
  description:
    "Set a vacancy's interview panel (people's ids, up to 10; an empty list clears it). Works in any status, closed included. Interviews already scheduled keep their interviewers",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    panel_member_ids: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLID))) },
  },
  async resolve(_, args, context) {
    await needHR(context, "set the interview panel");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    return vacancy.update({ panel_member_ids: await checkPanel(args.panel_member_ids) });
  },
};

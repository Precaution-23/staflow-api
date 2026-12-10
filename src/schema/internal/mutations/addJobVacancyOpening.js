const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.JobVacancyType,
  description: "Add openings to a job (default 1), e.g. to hire another of its candidates months later. Works in any status, closed included, and doesn't republish the job",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, count: { type: GraphQLInt, defaultValue: 1 } },
  async resolve(_, args, context) {
    await needHR(context, "change openings");
    const count = Number(args.count ?? 1);
    if (!Number.isInteger(count) || count < 1 || count > 50) throw new Error("Add from 1 to 50 openings");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    return vacancy.update({ openings: vacancy.openings + count });
  },
};

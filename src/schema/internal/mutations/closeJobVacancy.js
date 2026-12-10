const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.JobVacancyType,
  description: "Stop accepting candidates for a published vacancy",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    await needHR(context, "close job vacancies");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    if (vacancy.status === "draft") throw new Error("Drafts cannot be closed. Delete the draft instead");
    if (vacancy.status === "closed") return vacancy;
    return vacancy.update({ status: "closed", closed_at: new Date() });
  },
};

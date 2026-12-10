const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const v = require("../../../helpers/jobVacancy");

module.exports = {
  type: T.JobVacancyType,
  description: "Publish a draft, or reopen a closed vacancy. Returns the share links",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    await needHR(context, "publish job vacancies");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    if (vacancy.status === "published") return vacancy;
    const errors = v.validateForPublish(vacancy);
    if (errors.length) throw v.fail(errors);
    return vacancy.update({ status: "published", published_at: vacancy.published_at || new Date(), closed_at: null });
  },
};

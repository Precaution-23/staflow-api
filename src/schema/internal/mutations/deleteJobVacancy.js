const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: GraphQLBoolean,
  description: "Delete a draft vacancy. Published or closed vacancies must be closed instead, so shared links and history are kept",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    await needHR(context, "delete job vacancies");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    if (vacancy.status !== "draft") throw new Error("Only draft vacancies can be deleted. Close this vacancy instead");
    if ((await vacancy.countJobApplications()) > 0) throw new Error("This vacancy has applications and can't be deleted. Close it instead");
    await vacancy.destroy();
    return true;
  },
};

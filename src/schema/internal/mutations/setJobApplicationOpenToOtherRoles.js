const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.JobApplicationType,
  description: "Record whether the candidate agreed to be considered for other roles",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, open_to_other_roles: { type: new GraphQLNonNull(GraphQLBoolean) } },
  async resolve(_, args, context) {
    await needHR(context, "change this");
    const application = await models.JobApplication.findByPk(args.id);
    if (!application) throw new Error("Job application not found");
    return application.update({ open_to_other_roles: args.open_to_other_roles });
  },
};

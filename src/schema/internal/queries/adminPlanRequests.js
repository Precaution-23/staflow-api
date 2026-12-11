const { GraphQLBoolean } = require("graphql");
const { PlanRequestType, GraphQLList, GraphQLNonNull } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PlanRequestType))),
  description: "Companies' plan requests and the team's changes, newest first (at most 500). StaFlow admins only",
  args: { pending_only: { type: GraphQLBoolean, description: "Only requests waiting for a decision" } },
  async resolve(_, args) {
    await admin.signedInAdmin();
    return admin.requests({ pendingOnly: !!args.pending_only });
  },
};

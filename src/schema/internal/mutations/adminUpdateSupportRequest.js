const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { AdminSupportRequestType } = require("../../types/support");
const admin = require("../../../helpers/admin");
const support = require("../../../helpers/support");

module.exports = {
  type: new GraphQLNonNull(AdminSupportRequestType),
  description: "Changes a support request's status (whoever sent it hears by email) or the team's private note. StaFlow admins only",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    status: { type: GraphQLString, description: "new, in_progress, waiting, done or wont_do" },
    note: { type: GraphQLString, description: "Only the team sees it" },
  },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    return support.adminUpdate(me, args.id, args);
  },
};

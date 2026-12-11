const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { AdminCompanyType } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(AdminCompanyType),
  description: "Moves the company to the plan it asked for, and tells whoever asked. StaFlow admins only",
  args: {
    company_id: { type: new GraphQLNonNull(GraphQLID) },
    request_id: { type: new GraphQLNonNull(GraphQLID) },
    free_until: { type: GraphQLString, description: "YYYY-MM-DD: nothing to pay until then" },
    note: { type: GraphQLString, description: "Sent to whoever asked" },
  },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    return admin.approveRequest(me, args.company_id, args.request_id, args);
  },
};

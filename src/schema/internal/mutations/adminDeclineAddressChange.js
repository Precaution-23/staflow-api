const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { AdminCompanyType } = require("../../types/admin");
const admin = require("../../../helpers/admin");
const { declineRequest } = require("../../../helpers/addressRequests");

module.exports = {
  type: new GraphQLNonNull(AdminCompanyType),
  description: "Declines a company's request for a new address. StaFlow admins only",
  args: {
    company_id: { type: new GraphQLNonNull(GraphQLID) },
    note: { type: GraphQLString, description: "Goes in the email to the company" },
  },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    await declineRequest(me, args.company_id, args);
    return admin.company(args.company_id);
  },
};

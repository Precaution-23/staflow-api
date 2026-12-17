const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { AdminCompanyType } = require("../../types/admin");
const admin = require("../../../helpers/admin");
const { setAddress } = require("../../../helpers/addressRequests");

module.exports = {
  type: new GraphQLNonNull(AdminCompanyType),
  description: "Gives a company a new address now (approving its request, if it asked for this one). The old address keeps forwarding and stays the company's. StaFlow admins only",
  args: {
    company_id: { type: new GraphQLNonNull(GraphQLID) },
    address: { type: new GraphQLNonNull(GraphQLString) },
    note: { type: GraphQLString, description: "Goes in the email to the company" },
  },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    await setAddress(me, args.company_id, args);
    return admin.company(args.company_id);
  },
};

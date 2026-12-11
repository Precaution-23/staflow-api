const { GraphQLID, GraphQLNonNull } = require("graphql");
const { AdminCompanyDetailsType } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: AdminCompanyDetailsType,
  description: "One company with its plan history, newest first. StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }) {
    await admin.signedInAdmin();
    const company = await admin.company(id);
    if (!company) return null;
    return { company, history: await admin.requests({ companyId: id }) };
  },
};

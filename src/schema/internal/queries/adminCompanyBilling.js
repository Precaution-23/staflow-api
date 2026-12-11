const { GraphQLNonNull, GraphQLID } = require("graphql");
const { BillingStandingType } = require("../../types/billing");
const admin = require("../../../helpers/admin");
const billing = require("../../../helpers/billing");
const tenancy = require("../../../utils/tenancy");

module.exports = {
  type: new GraphQLNonNull(BillingStandingType),
  description: "A company's people against its invoice, the next quarterly check and past ones. StaFlow admins only",
  args: { company_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { company_id: companyId }) {
    await admin.signedInAdmin();
    return tenancy.runAs({ ...tenancy.current(), companyId: Number(companyId) }, () => billing.standing());
  },
};

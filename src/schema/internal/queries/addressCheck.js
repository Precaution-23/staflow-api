const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { AddressCheckType } = require("../../types/company");
const { checkAddress } = require("../../../helpers/companies");
const auth = require("../../../helpers/auth");
const tenancy = require("../../../utils/tenancy");

module.exports = {
  type: new GraphQLNonNull(AddressCheckType),
  description: "Whether a company address can be had, for sign-up's picker and asking to change address. A signed-in company may take back its own old addresses",
  args: {
    address: { type: new GraphQLNonNull(GraphQLString), description: "kente, or kente.staflow.app" },
    company_id: { type: GraphQLID, description: "StaFlow admins: check for this company, which may take back its own old addresses" },
  },
  async resolve(_, { address, company_id: forCompany }, context) {
    auth.limit(`address:${context.ip}`, { max: 120, minutes: 15 });
    const { companyId, adminId } = tenancy.current() ?? {};
    const checked = await checkAddress(address, { companyId: companyId ?? (adminId && forCompany ? Number(forCompany) : null) });
    return { address: checked.address, available: !checked.problem, problem: checked.problem };
  },
};

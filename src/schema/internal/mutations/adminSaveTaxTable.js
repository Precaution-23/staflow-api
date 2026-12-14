const { GraphQLNonNull, GraphQLID } = require("graphql");
const { TaxTableType, TaxTableInput } = require("../../types/payroll");
const admin = require("../../../helpers/admin");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(TaxTableType),
  description: "Adds PAYE bands or SSNIT rates from a date, or changes a table when id is sent. StaFlow admins only",
  args: { id: { type: GraphQLID }, input: { type: new GraphQLNonNull(TaxTableInput) } },
  async resolve(_, { id, input }) {
    const me = await admin.signedInAdmin();
    return payroll.saveTaxTable(me, { ...input, id });
  },
};

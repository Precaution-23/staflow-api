const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayItemType, PayItemInput } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(PayItemType),
  description: "Adds an allowance or deduction, or changes one when id is sent (payroll.manage)",
  args: { id: { type: GraphQLID }, input: { type: new GraphQLNonNull(PayItemInput) } },
  async resolve(_, { id, input }, context) {
    (await context()).need("payroll.manage", "change the allowances and deductions");
    return payroll.savePayItem(id, input);
  },
};

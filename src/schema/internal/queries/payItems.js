const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PayItemType } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PayItemType))),
  description: "The company's allowances and deductions, archived ones last (payroll.manage)",
  async resolve(_, __, context) {
    (await context()).need("payroll.manage", "see the allowances and deductions");
    return payroll.payItems();
  },
};

const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PayrollPersonType } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PayrollPersonType))),
  description: "Everyone active, with their payroll details, pay items and what's missing before they can be paid (payroll.manage)",
  async resolve(_, __, context) {
    (await context()).need("payroll.manage", "see payroll");
    return payroll.people();
  },
};

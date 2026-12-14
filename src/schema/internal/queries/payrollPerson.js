const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayrollPersonType } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(PayrollPersonType),
  description: "One person's payroll details and pay items (payroll.manage)",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    (await context()).need("payroll.manage", "see payroll");
    return payroll.person(user_id);
  },
};

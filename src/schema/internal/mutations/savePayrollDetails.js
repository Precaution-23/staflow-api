const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayrollPersonType, PayrollDetailsInput } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(PayrollPersonType),
  description: "Saves someone's payroll details, and their Ghana Card, SSNIT, TIN and bank details on their profile (payroll.manage)",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) }, input: { type: new GraphQLNonNull(PayrollDetailsInput) } },
  async resolve(_, { user_id, input }, context) {
    (await context()).need("payroll.manage", "change payroll details");
    return payroll.saveDetails(user_id, input);
  },
};

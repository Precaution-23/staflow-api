const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayslipType } = require("../../types/payroll");
const payslips = require("../../../helpers/payslips");

module.exports = {
  type: new GraphQLNonNull(PayslipType),
  description: "A payslip: your own, or anyone's for payroll.manage and the run's second approver",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return payslips.payslip(await context(), id);
  },
};

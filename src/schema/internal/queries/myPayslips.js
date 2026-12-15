const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PayslipType } = require("../../types/payroll");
const payslips = require("../../../helpers/payslips");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PayslipType))),
  description: "Your payslips, newest first",
  async resolve(_, __, context) {
    return payslips.mine(await context());
  },
};

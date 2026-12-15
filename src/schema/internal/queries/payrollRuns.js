const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PayRunType))),
  description: "Pay runs, newest month first (payroll.manage, or the second approver)",
  async resolve(_, __, context) {
    await payRuns.needSee(await context());
    return payRuns.runs();
  },
};

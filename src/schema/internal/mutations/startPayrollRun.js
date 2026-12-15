const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "Starts the pay run for a month, with everyone on payroll who worked in it (payroll.manage)",
  args: { period: { type: new GraphQLNonNull(GraphQLString), description: "YYYY-MM" }, pay_date: { type: GraphQLString, description: "YYYY-MM-DD; the month's last day if not sent" } },
  async resolve(_, args, context) {
    const ctx = await context();
    return payRuns.startRun(ctx, args);
  },
};

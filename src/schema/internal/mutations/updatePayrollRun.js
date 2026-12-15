const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "Changes a draft run's pay date (payroll.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, pay_date: { type: GraphQLString } },
  async resolve(_, args, context) {
    const ctx = await context();
    return payRuns.updateRun(ctx, args.id, { pay_date: args.pay_date });
  },
};

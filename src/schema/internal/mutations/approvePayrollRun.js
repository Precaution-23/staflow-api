const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "HR's approval (payroll.manage), or the second approver's. The last approval locks it",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, note: { type: GraphQLString } },
  async resolve(_, args, context) {
    const ctx = await context();
    return payRuns.approveRun(ctx, args.id, args.note);
  },
};

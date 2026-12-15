const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "Sends a draft run for approval (payroll.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, note: { type: GraphQLString } },
  async resolve(_, args, context) {
    const ctx = await context();
    return payRuns.submitRun(ctx, args.id, args.note);
  },
};

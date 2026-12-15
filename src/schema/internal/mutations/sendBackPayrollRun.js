const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "Sends a run in review back to draft, saying why (payroll.manage, or the second approver)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, note: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, args, context) {
    const ctx = await context();
    return payRuns.sendBack(ctx, args.id, args.note);
  },
};

const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "Rebuilds a draft run (or one person's line) from people's current details; changes made in the run are lost (payroll.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, user_id: { type: GraphQLID, description: "Only this person" } },
  async resolve(_, args, context) {
    const ctx = await context();
    return payRuns.refreshRun(ctx, args.id, args.user_id ?? null);
  },
};

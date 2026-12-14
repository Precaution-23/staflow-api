const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayBreakdownType } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(PayBreakdownType),
  description: "What someone's pay comes to this month, from their salary and pay items (payroll.manage)",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    ctx.need("payroll.manage", "see payroll");
    return payroll.preview(ctx, user_id);
  },
};

const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayrollSettingsType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayrollSettingsType),
  description: "Names who gives pay runs their second approval, or no one (payroll.manage)",
  args: { second_approver_id: { type: GraphQLID } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("payroll.manage", "change payroll settings");
    return payRuns.updateSettings(ctx, { second_approver_id: args.second_approver_id ?? null });
  },
};

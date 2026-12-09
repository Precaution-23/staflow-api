const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { BalancesType } = require("../../types/timeOff");
const { balancesFor, seesAll, todayIn, isDate } = require("../../../helpers/timeOff");
const { managerOf } = require("../../../helpers/orgChart");

module.exports = {
  type: new GraphQLNonNull(BalancesType),
  description: "Someone's balances in the leave year holding a date: yours, your reports', or anyone's with timeoff.manage or approve_all",
  args: {
    user_id: { type: GraphQLID, description: "Leave out for your own" },
    on: { type: GraphQLString, description: "YYYY-MM-DD; default today" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const userId = Number(args.user_id ?? ctx.user.id);
    if (userId !== Number(ctx.user.id) && !seesAll(ctx) && (await managerOf(userId)) !== Number(ctx.user.id)) {
      throw new Error("You can't see this person's time off");
    }
    const on = args.on && isDate(args.on) ? args.on : todayIn(ctx.company);
    return balancesFor(userId, on);
  },
};

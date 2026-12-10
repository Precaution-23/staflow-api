const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.CompensationHistoryType),
  description: "Someone's pay: current, upcoming and the history. Empty user_id: your own. HR sees anyone's; managers their reports'.",
  args: { user_id: { type: g.GraphQLID } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    const id = user_id ?? ctx.user.id;
    await pay.needView(ctx, id);
    return pay.history(id);
  },
};

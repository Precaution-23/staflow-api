const { GraphQLNonNull, GraphQLID } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description: "Cancels approved leave: your own before it starts, or anyone's at any time with timeoff.manage. The days go back.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const request = await t.findVisible(ctx, id);
    if (request.status !== "approved") throw new Error(`This request is ${request.status}, not approved`);
    if (!t.canCancel(ctx, request, t.todayIn(ctx.company))) {
      throw new Error("Leave that has started can only be cancelled by HR");
    }
    await request.update({ status: "cancelled", cancelled_by: ctx.user.id, cancelled_at: new Date() });
    t.notify(t.notifyCancelled, ctx.company, request);
    return request;
  },
};

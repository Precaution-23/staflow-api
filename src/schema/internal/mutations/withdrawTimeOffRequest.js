const { GraphQLNonNull, GraphQLID } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description: "Takes back your own pending request",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const request = await t.findVisible(ctx, id);
    if (Number(request.user_id) !== Number(ctx.user.id)) throw new Error("Only they can withdraw their request");
    if (request.status !== "pending") throw new Error(`This request is already ${request.status}`);
    await request.update({ status: "withdrawn" });
    t.notify(t.notifyWithdrawn, ctx.company, request);
    return request;
  },
};

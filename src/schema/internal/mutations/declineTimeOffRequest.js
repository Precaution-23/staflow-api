const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description: "Declines a pending request, with a reason the employee is sent",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, note: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { id, note }, context) {
    const ctx = await context();
    await t.findVisible(ctx, id);
    const reason = t.text(note);
    if (!reason) throw new RequestError([{ field: "note", message: "Say why, so they know what to do next" }]);
    if (reason.length > 1000) throw new RequestError([{ field: "note", message: "Use 1,000 characters or fewer" }]);
    const request = await sequelize.transaction(async (transaction) => {
      const r = await models.TimeOffRequest.findByPk(id, { lock: true, transaction });
      if (r.status !== "pending") throw new Error(`This request is already ${r.status}`);
      if (!t.canDecide(ctx, r)) throw new Error("You can't decide this request");
      return r.update(
        { status: "declined", decided_by: ctx.user.id, decided_at: new Date(), decision_note: reason },
        { transaction },
      );
    });
    t.notify(t.notifyDecided, ctx.company, request);
    return request;
  },
};

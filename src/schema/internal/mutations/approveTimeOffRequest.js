const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description:
    "Approves a pending request: whoever it's waiting on, or anyone with timeoff.approve_all. With two steps, a manager's approval sends it to HR to confirm.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, note: { type: GraphQLString } },
  async resolve(_, { id, note }, context) {
    const ctx = await context();
    await t.findVisible(ctx, id);
    const s = await t.settings();
    let final;
    const request = await sequelize.transaction(async (transaction) => {
      const r = await models.TimeOffRequest.findByPk(id, { lock: true, transaction });
      if (r.status !== "pending") throw new Error(`This request is already ${r.status}`);
      if (!t.canDecide(ctx, r)) throw new Error("You can't decide this request");
      final = ctx.can("timeoff.approve_all") || !s.two_step || !!r.manager_approved_by;
      if (final) {
        return r.update(
          { status: "approved", decided_by: ctx.user.id, decided_at: new Date(), decision_note: t.text(note) },
          { transaction },
        );
      }
      return r.update(
        { manager_approved_by: ctx.user.id, manager_approved_at: new Date(), manager_note: t.text(note), approver_id: null },
        { transaction },
      );
    });
    t.notify(final ? t.notifyDecided : t.notifyRequested, ctx.company, request);
    return request;
  },
};

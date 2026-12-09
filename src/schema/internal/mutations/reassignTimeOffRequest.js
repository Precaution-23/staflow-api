const { GraphQLNonNull, GraphQLID } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description: "Passes a pending request to someone else to decide, or to the HR queue with no approver_id (timeoff.approve_all)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, approver_id: { type: GraphQLID } },
  async resolve(_, { id, approver_id }, context) {
    const ctx = await context();
    const request = await t.findVisible(ctx, id);
    if (!t.canReassign(ctx, request)) {
      throw new Error(
        request.status !== "pending"
          ? `This request is already ${request.status}`
          : request.manager_approved_by
            ? "A manager has approved it; it's waiting for HR"
            : "You can't pass this request on",
      );
    }
    let approverId = null;
    if (approver_id != null) {
      const approver = await models.User.findByPk(approver_id);
      if (!approver || approver.status !== "active") throw new Error("Choose someone whose account is on");
      if (approver.id === request.user_id) throw new Error("Nobody can approve their own time off");
      approverId = approver.id;
    }
    if (Number(request.approver_id ?? 0) === Number(approverId ?? 0)) return request;
    await request.update({ approver_id: approverId });
    t.notify(t.notifyReassigned, ctx.company, request);
    return request;
  },
};

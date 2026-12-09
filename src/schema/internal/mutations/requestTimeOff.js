const { GraphQLNonNull, GraphQLID } = require("graphql");
const { RequestType, TimeOffRequestInput } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description:
    "Asks for time off. It goes to the person's manager, or the HR queue when there's none; types that don't need approval are approved at once. " +
    "With user_id (timeoff.manage) HR records it for someone: the notice, backdating and balance rules don't apply, and it's approved at once if they also have timeoff.approve_all.",
  args: {
    input: { type: new GraphQLNonNull(TimeOffRequestInput) },
    user_id: { type: GraphQLID, description: "timeoff.manage: whose time off it is; leave out for your own" },
  },
  async resolve(_, { input, user_id }, context) {
    const ctx = await context();
    let employee = ctx.user;
    if (user_id != null && Number(user_id) !== Number(ctx.user.id)) {
      ctx.need("timeoff.manage", "record time off for others");
      employee = await models.User.findByPk(user_id);
      if (!employee || employee.status === "disabled") throw new Error("Person not found");
    }
    const recording = employee.id !== ctx.user.id;

    const type = await models.TimeOffType.findByPk(input.type_id);
    const document = await t.checkDocument(input.document_file_id, employee.id);
    const { errors, count } = await t.checkRequest(input, {
      type,
      userId: employee.id,
      recording,
      today: t.todayIn(ctx.company),
      hasDocument: !!document.file,
    });
    errors.push(...document.errors);
    if (errors.length) throw new RequestError(errors);

    const approvedNow = !type.requires_approval || (recording && ctx.can("timeoff.approve_all"));
    const request = await models.TimeOffRequest.create({
      user_id: employee.id,
      type_id: type.id,
      start_date: input.start_date,
      end_date: input.end_date,
      start_half_day: !!input.start_half_day,
      end_half_day: !!input.end_half_day,
      days: count.days,
      reason: t.text(input.reason),
      document_file_id: document.file?.id ?? null,
      status: approvedNow ? "approved" : "pending",
      approver_id: approvedNow ? null : await t.firstApprover(employee.id),
      decided_by: approvedNow && type.requires_approval ? ctx.user.id : null,
      decided_at: approvedNow ? new Date() : null,
      created_by: ctx.user.id,
    });
    request.type = type;

    if (!approvedNow) t.notify(t.notifyRequested, ctx.company, request);
    else if (recording) t.notify(t.notifyRecorded, ctx.company, request);
    return request;
  },
};

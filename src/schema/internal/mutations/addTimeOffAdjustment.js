const { GraphQLNonNull, GraphQLID, GraphQLFloat, GraphQLString } = require("graphql");
const { AdjustmentType } = require("../../types/timeOff");
const t = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(AdjustmentType),
  description:
    "Adds days to someone's leave year, or takes them away with a negative number (timeoff.manage). A person can have as many as needed, each with its reason.",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    type_id: { type: new GraphQLNonNull(GraphQLID) },
    days: { type: new GraphQLNonNull(GraphQLFloat) },
    reason: { type: new GraphQLNonNull(GraphQLString) },
    year_start: { type: GraphQLString, description: "The leave year's first day; leave out for their current leave year" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("timeoff.manage", "add or remove days");
    const [user, type, s] = await Promise.all([
      models.User.findByPk(args.user_id),
      models.TimeOffType.findByPk(args.type_id),
      t.settings(),
    ]);
    if (!user) throw new Error("Person not found");
    const errors = [];
    const fail = (field, message) => errors.push({ field, message });
    if (!type) fail("type_id", "Choose a type of leave");
    else if (type.days_per_year === null) fail("type_id", `${type.name} leave has no yearly allowance to change`);
    const days = Number(args.days);
    if (!Number.isFinite(days) || days === 0 || (days * 2) % 1 !== 0 || Math.abs(days) > 365) {
      fail("days", "Use whole or half days, e.g. 2 or -0.5");
    }
    const reason = t.text(args.reason);
    if (!reason) fail("reason", "Say why, so it's clear later");
    else if (reason.length > 500) fail("reason", "Use 500 characters or fewer");

    const startDate = await t.startDateOf(user.id);
    let year = t.leaveYear(s.leave_year, startDate, t.todayIn(ctx.company));
    if (args.year_start) {
      if (!t.isDate(args.year_start)) fail("year_start", "Choose a leave year");
      else {
        year = t.leaveYear(s.leave_year, startDate, args.year_start);
        if (year && year.start !== args.year_start) fail("year_start", "That isn't the first day of one of their leave years");
      }
    }
    if (!year) fail("year_start", "Add their start date first: their leave year runs from it");
    if (errors.length) throw new RequestError(errors);

    const adjustment = await models.TimeOffAdjustment.create({
      user_id: user.id,
      type_id: type.id,
      year_start: year.start,
      days,
      reason,
      created_by: ctx.user.id,
    });
    adjustment.type = type;
    return adjustment;
  },
};

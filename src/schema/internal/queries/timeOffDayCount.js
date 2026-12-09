const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean } = require("graphql");
const { DayCountType } = require("../../types/timeOff");
const { countDays, balanceFor, isDate } = require("../../../helpers/timeOff");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(DayCountType),
  description: "How many days some dates would use, and the balance they'd come from, for the request form",
  args: {
    type_id: { type: new GraphQLNonNull(GraphQLID) },
    start_date: { type: new GraphQLNonNull(GraphQLString) },
    end_date: { type: new GraphQLNonNull(GraphQLString) },
    start_half_day: { type: GraphQLBoolean },
    end_half_day: { type: GraphQLBoolean },
    user_id: { type: GraphQLID, description: "timeoff.manage: whose balance; leave out for your own" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const userId = args.user_id ?? ctx.user.id;
    if (Number(userId) !== Number(ctx.user.id)) ctx.need("timeoff.manage", "record time off for others");
    const type = await models.TimeOffType.findByPk(args.type_id);
    if (!type) throw new Error("Leave type not found");
    const count = await countDays(type, args.start_date, args.end_date, !!args.start_half_day, !!args.end_half_day);
    const balance = isDate(args.start_date) && type.days_per_year !== null ? await balanceFor(userId, type, args.start_date) : null;
    return { ...count, balance };
  },
};

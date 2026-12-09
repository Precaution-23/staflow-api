const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { Op } = require("sequelize");
const { RequestPageType } = require("../../types/timeOff");
const { seesAll } = require("../../../helpers/timeOff");
const { managerOf } = require("../../../helpers/orgChart");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RequestPageType),
  description:
    "Time off requests, latest dates first. Yours by default; a report's with user_id; everyone's with everyone (timeoff.manage or approve_all).",
  args: {
    user_id: { type: GraphQLID },
    everyone: { type: GraphQLBoolean },
    status: { type: GraphQLString, description: "pending, approved, declined, withdrawn or cancelled; leave out for all" },
    type_id: { type: GraphQLID },
    from: { type: GraphQLString, description: "Time off ending on or after this date" },
    to: { type: GraphQLString, description: "Time off starting on or before this date" },
    limit: { type: GraphQLInt, defaultValue: 50 },
    offset: { type: GraphQLInt, defaultValue: 0 },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const where = {};
    if (args.everyone) {
      if (!seesAll(ctx)) throw new Error("You can't see everyone's time off");
      if (args.user_id) where.user_id = args.user_id;
    } else {
      const userId = Number(args.user_id ?? ctx.user.id);
      if (userId !== Number(ctx.user.id) && !seesAll(ctx) && (await managerOf(userId)) !== Number(ctx.user.id)) {
        throw new Error("You can't see this person's time off");
      }
      where.user_id = userId;
    }
    if (args.status) where.status = args.status;
    if (args.type_id) where.type_id = args.type_id;
    if (args.from) where.end_date = { [Op.gte]: args.from };
    if (args.to) where.start_date = { [Op.lte]: args.to };
    const { count, rows } = await models.TimeOffRequest.findAndCountAll({
      where,
      include: [{ association: "type" }, { association: "user" }],
      order: [["start_date", "DESC"], ["id", "DESC"]],
      limit: Math.min(Math.max(args.limit ?? 50, 1), 200),
      offset: Math.max(args.offset ?? 0, 0),
    });
    return { total: count, items: rows };
  },
};

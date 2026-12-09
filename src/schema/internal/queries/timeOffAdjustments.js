const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString } = require("graphql");
const { AdjustmentType } = require("../../types/timeOff");
const { seesAll } = require("../../../helpers/timeOff");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AdjustmentType))),
  description: "Days HR added or took away for someone, newest first: your own, or anyone's with timeoff.manage or approve_all",
  args: {
    user_id: { type: GraphQLID, description: "Leave out for your own" },
    year_start: { type: GraphQLString, description: "Only this leave year" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const userId = Number(args.user_id ?? ctx.user.id);
    if (userId !== Number(ctx.user.id) && !seesAll(ctx)) throw new Error("You can't see this person's time off");
    return models.TimeOffAdjustment.findAll({
      where: { user_id: userId, ...(args.year_start ? { year_start: args.year_start } : {}) },
      include: [{ association: "type" }],
      order: [["createdAt", "DESC"]],
    });
  },
};

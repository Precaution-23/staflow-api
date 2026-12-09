const { GraphQLNonNull, GraphQLList, GraphQLBoolean } = require("graphql");
const { TimeOffTypeType } = require("../../types/timeOff");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(TimeOffTypeType))),
  description: "Leave types in their order. Archived ones only with include_archived (timeoff.settings).",
  args: { include_archived: { type: GraphQLBoolean, defaultValue: false } },
  async resolve(_, { include_archived }, context) {
    const ctx = await context();
    const all = include_archived && ctx.can("timeoff.settings");
    return models.TimeOffType.findAll({
      where: all ? {} : { active: true },
      order: [["active", "DESC"], ["position", "ASC"], ["name", "ASC"]],
    });
  },
};

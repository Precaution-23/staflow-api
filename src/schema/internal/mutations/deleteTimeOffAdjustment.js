const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Removes days HR added or took away (timeoff.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("timeoff.manage", "add or remove days");
    const adjustment = await models.TimeOffAdjustment.findByPk(id);
    if (!adjustment) throw new Error("Not found");
    await adjustment.destroy();
    return true;
  },
};

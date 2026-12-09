const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a leave type nobody has used (timeoff.settings). Used ones can only be archived.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change leave types");
    const type = await models.TimeOffType.findByPk(id);
    if (!type) throw new Error("Leave type not found");
    const used =
      (await models.TimeOffRequest.count({ where: { type_id: type.id } })) +
      (await models.TimeOffAdjustment.count({ where: { type_id: type.id } }));
    if (used) throw new Error(`${type.name} has been used, so it can only be archived`);
    await type.destroy();
    return true;
  },
};

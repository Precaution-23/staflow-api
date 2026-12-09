const { GraphQLNonNull, GraphQLList, GraphQLID } = require("graphql");
const { TimeOffTypeType } = require("../../types/timeOff");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(TimeOffTypeType))),
  description: "Puts leave types in this order (timeoff.settings). Types left out keep their place after these.",
  args: { ids: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLID))) } },
  async resolve(_, { ids }, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change leave types");
    const types = await models.TimeOffType.findAll({ order: [["position", "ASC"], ["name", "ASC"]] });
    const wanted = ids.map(Number);
    const ordered = [
      ...wanted.map((id) => types.find((t) => t.id === id)).filter(Boolean),
      ...types.filter((t) => !wanted.includes(t.id)),
    ];
    await sequelize.transaction(async (transaction) => {
      for (const [position, t] of ordered.entries()) {
        if (t.position !== position) await t.update({ position }, { transaction });
      }
    });
    return models.TimeOffType.findAll({ order: [["active", "DESC"], ["position", "ASC"], ["name", "ASC"]] });
  },
};

const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.CompensationFieldType))),
  description: "Puts the extra pay fields in this order. Needs pay.manage.",
  args: { ids: { type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(g.GraphQLID))) } },
  async resolve(_, { ids }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "reorder pay fields");
    for (const [i, id] of ids.entries()) await models.CompensationField.update({ position: i }, { where: { id } });
    return models.CompensationField.findAll({ order: [["position", "ASC"], ["id", "ASC"]] });
  },
};

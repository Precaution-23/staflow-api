const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.CompensationFieldType),
  description: "Adds an extra pay field (no id) or changes one; active false archives it. Needs pay.manage.",
  args: { id: { type: g.GraphQLID }, input: { type: new g.GraphQLNonNull(T.CompensationFieldInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "change pay fields");
    const field = id ? await models.CompensationField.findByPk(id) : null;
    if (id && !field) throw new Error("This field doesn't exist");
    return pay.saveField(ctx, field, input);
  },
};

const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.CompensationType),
  description: "Corrects a pay entry. Needs pay.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.CompensationInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "change pay");
    const entry = await models.Compensation.findByPk(id);
    if (!entry) throw new Error("This pay entry doesn't exist");
    return pay.updatePay(ctx, entry, input);
  },
};

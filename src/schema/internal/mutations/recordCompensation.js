const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.CompensationType),
  description: "Records a pay change for someone. Needs pay.manage.",
  args: { input: { type: new g.GraphQLNonNull(T.CompensationInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "record pay");
    return pay.recordPay(ctx, input);
  },
};

const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.BenefitType),
  description: "Adds a benefit to the catalogue (no id) or changes one; active false archives it. Needs pay.manage.",
  args: { id: { type: g.GraphQLID }, input: { type: new g.GraphQLNonNull(T.BenefitInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "change benefits");
    const benefit = id ? await models.Benefit.findByPk(id) : null;
    if (id && !benefit) throw new Error("This benefit doesn't exist");
    return pay.saveBenefit(benefit, input);
  },
};

const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.UserBenefitType),
  description: "Enrols someone in a benefit. Needs pay.manage.",
  args: { input: { type: new g.GraphQLNonNull(T.UserBenefitInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "enrol people in benefits");
    return pay.enrol(input);
  },
};

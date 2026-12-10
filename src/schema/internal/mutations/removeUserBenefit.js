const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Takes someone off a benefit. Needs pay.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "change enrolments");
    const ub = await models.UserBenefit.findByPk(id);
    if (!ub) throw new Error("This enrolment doesn't exist");
    await ub.destroy();
    return true;
  },
};

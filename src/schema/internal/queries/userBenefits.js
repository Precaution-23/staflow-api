const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.UserBenefitType))),
  description: "Benefits someone is enrolled in (user_id; empty: yours), or everyone in one benefit (benefit_id, pay.manage).",
  args: { user_id: { type: g.GraphQLID }, benefit_id: { type: g.GraphQLID } },
  async resolve(_, { user_id, benefit_id }, context) {
    const ctx = await context();
    if (benefit_id) {
      ctx.need("pay.manage", "see who's enrolled");
      return models.UserBenefit.findAll({ where: { benefit_id }, order: [["createdAt", "ASC"]] });
    }
    const id = user_id ?? ctx.user.id;
    await pay.needView(ctx, id);
    return models.UserBenefit.findAll({ where: { user_id: id }, order: [["createdAt", "ASC"]] });
  },
};

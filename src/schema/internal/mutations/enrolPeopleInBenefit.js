const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.UserBenefitType))),
  description:
    "Enrols several people in one benefit with the same coverage dates and notes, all or none: anyone already in it stops the lot. Needs pay.manage.",
  args: {
    benefit_id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    user_ids: { type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(g.GraphQLID))) },
    input: { type: T.UserBenefitInput, description: "Coverage dates, dependants and notes for all of them; user_id and benefit_id are ignored" },
  },
  async resolve(_, { benefit_id, user_ids, input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "enrol people in benefits");
    const { user_id, benefit_id: _b, ...details } = input ?? {};
    return pay.enrolMany(benefit_id, user_ids, details);
  },
};

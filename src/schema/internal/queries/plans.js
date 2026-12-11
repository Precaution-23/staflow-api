const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PlanType } = require("../../types/plans");
const { PLANS, withMinimum } = require("../../../helpers/plans");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PlanType))),
  description: "StaFlow's plans, cheapest first, for the pricing page. No sign-in needed",
  resolve: () => PLANS.map(withMinimum),
};

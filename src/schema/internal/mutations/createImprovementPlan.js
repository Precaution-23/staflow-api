const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.ImprovementPlanType),
  description: "Writes an improvement plan, as a draft. For their manager, or HR.",
  args: { input: { type: new g.GraphQLNonNull(T.ImprovementPlanInput) } },
  async resolve(_, { input }, context) {
    return p.createPlan(await context(), input);
  },
};

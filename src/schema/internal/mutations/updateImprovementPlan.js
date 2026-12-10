const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.ImprovementPlanType),
  description: "Changes a draft plan.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.ImprovementPlanInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    return p.updatePlan(ctx, await p.planFor(ctx, id), input);
  },
};

const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: T.ImprovementPlanType,
  description: "Cancels a plan; a draft is deleted (and null comes back).",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    return p.cancelPlan(ctx, await p.planFor(ctx, id));
  },
};

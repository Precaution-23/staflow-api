const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.ImprovementPlanType),
  description: "The person accepts their plan, with optional comments. It starts.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, comments: { type: g.GraphQLString } },
  async resolve(_, { id, comments }, context) {
    const ctx = await context();
    return p.acceptPlan(ctx, await p.planFor(ctx, id), comments);
  },
};

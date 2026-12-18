const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.ImprovementPlanType),
  description: "A check-in: stage initial | mid | final. The final one needs the outcome (achieved | not_achieved | extended) and completes the plan.",
  args: {
    id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    stage: { type: new g.GraphQLNonNull(g.GraphQLString) },
    notes: { type: new g.GraphQLNonNull(g.GraphQLString) },
    outcome: { type: g.GraphQLString },
    outcome_notes: { type: g.GraphQLString },
    file_ids: { type: new g.GraphQLList(new g.GraphQLNonNull(g.GraphQLID)), description: "Up to 5 files you uploaded (area performance) for this check-in" },
  },
  async resolve(_, { id, ...args }, context) {
    const ctx = await context();
    const plan = await p.planFor(ctx, id);
    await p.addPlanReview(ctx, plan, args);
    return plan.reload();
  },
};

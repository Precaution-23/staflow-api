const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceObjectiveType),
  description: "Your rating (and comments) on an objective for a review, before you submit it. stage: initial (mid-year) | final (year-end).",
  args: {
    id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    stage: { type: new g.GraphQLNonNull(g.GraphQLString) },
    rating: { type: g.GraphQLInt },
    comments: { type: g.GraphQLString },
  },
  async resolve(_, { id, ...args }, context) {
    const ctx = await context();
    const o = await models.PerformanceObjective.findByPk(id);
    if (!o) throw new Error("This objective doesn't exist");
    await p.rateObjective(ctx, o, args);
    return p.objectiveView(ctx, await p.agreementFor(ctx, o.agreement_id), o);
  },
};

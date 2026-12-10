const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAgreementType),
  description: "Submits your mid-year (initial) or year-end (final) review, once every objective is rated. Completes the agreement when both year-end reviews are in.",
  args: {
    id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    stage: { type: new g.GraphQLNonNull(g.GraphQLString) },
    input: { type: T.PerformanceReviewInput },
  },
  async resolve(_, { id, stage, input }, context) {
    const ctx = await context();
    return T.withStage(await p.submitReview(ctx, await p.agreementFor(ctx, id), stage, input ?? {}));
  },
};

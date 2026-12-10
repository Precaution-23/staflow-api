const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAgreementType),
  description: "Reopens one side's submitted review so they can change it. side: employee | manager. Needs performance.manage.",
  args: {
    id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    stage: { type: new g.GraphQLNonNull(g.GraphQLString) },
    side: { type: new g.GraphQLNonNull(g.GraphQLString) },
  },
  async resolve(_, { id, stage, side }, context) {
    const ctx = await context();
    return T.withStage(await p.reopenReview(ctx, await p.agreementFor(ctx, id), stage, side));
  },
};

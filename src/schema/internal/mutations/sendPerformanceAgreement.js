const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAgreementType),
  description: "Sends a draft to the person to agree. Objective weights must add up to 100.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    return T.withStage(await p.sendAgreement(ctx, await p.agreementFor(ctx, id)));
  },
};

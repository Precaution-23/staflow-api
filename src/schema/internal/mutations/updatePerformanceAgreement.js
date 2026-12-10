const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAgreementType),
  description: "Changes a draft or sent agreement (a sent one goes back to draft). For their manager, or HR.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.UpdatePerformanceAgreementInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    return T.withStage(await p.updateAgreement(ctx, await p.agreementFor(ctx, id), input));
  },
};

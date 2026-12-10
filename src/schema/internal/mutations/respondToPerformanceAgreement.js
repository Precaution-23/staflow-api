const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAgreementType),
  description: "The person agrees (accept: true), or sends it back asking for changes (comments needed).",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, accept: { type: new g.GraphQLNonNull(g.GraphQLBoolean) }, comments: { type: g.GraphQLString } },
  async resolve(_, { id, accept, comments }, context) {
    const ctx = await context();
    return T.withStage(await p.respondToAgreement(ctx, await p.agreementFor(ctx, id), { accept, comments }));
  },
};

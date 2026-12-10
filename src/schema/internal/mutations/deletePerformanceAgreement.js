const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Deletes an agreement: their manager while it's a draft or sent; HR any time.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    return p.deleteAgreement(ctx, await p.agreementFor(ctx, id));
  },
};

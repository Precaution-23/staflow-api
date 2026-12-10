const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAgreementType),
  description: "Starts someone's agreement for a year, as a draft. For their manager, or HR.",
  args: { input: { type: new g.GraphQLNonNull(T.CreatePerformanceAgreementInput) } },
  async resolve(_, { input }, context) {
    return T.withStage(await p.createAgreement(await context(), input));
  },
};

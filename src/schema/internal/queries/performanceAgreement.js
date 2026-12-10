const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: T.PerformanceAgreementType,
  description: "One agreement: for the person, their manager, or HR (performance.manage).",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    return T.withStage(await p.agreementFor(await context(), id));
  },
};

const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: T.ImprovementPlanType,
  description: "One improvement plan: for the person (once sent), their manager, or HR.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    return p.planFor(await context(), id);
  },
};

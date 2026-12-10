const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceSummaryType),
  description: "The year at a glance. Needs performance.manage.",
  args: { year: { type: new g.GraphQLNonNull(g.GraphQLInt) } },
  async resolve(_, { year }, context) {
    return p.summary(await context(), year);
  },
};

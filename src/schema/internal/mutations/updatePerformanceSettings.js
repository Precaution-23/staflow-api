const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceSettingsType),
  description: "Changes the rating scale, overall ratings and deadlines. Needs performance.manage.",
  args: { input: { type: new g.GraphQLNonNull(T.PerformanceSettingsInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("performance.manage", "change performance settings");
    return p.saveSettings(ctx, input);
  },
};

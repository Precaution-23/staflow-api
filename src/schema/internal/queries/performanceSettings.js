const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceSettingsType),
  description: "The rating scale, overall ratings and deadlines. Anyone signed in.",
  async resolve(_, __, context) {
    await context();
    return p.settings();
  },
};

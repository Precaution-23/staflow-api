const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: T.PerformanceAgreementType,
  description: "Your agreement for a year, once it's been sent to you; empty if none.",
  args: { year: { type: new g.GraphQLNonNull(g.GraphQLInt) } },
  async resolve(_, { year }, context) {
    const ctx = await context();
    const a = await models.PerformanceAgreement.findOne({ where: { employee_id: ctx.user.id, period_year: year } });
    return a && (a.status !== "draft" || a.change_request) ? T.withStage(a) : null;
  },
};

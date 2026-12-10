const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.PerformanceAgreementType))),
  description: "One person's agreements, newest year first: for HR, or the manager on them.",
  args: { employee_id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { employee_id }, context) {
    const ctx = await context();
    const all = await models.PerformanceAgreement.findAll({ where: { employee_id }, order: [["period_year", "DESC"]] });
    const mine = Number(employee_id) === Number(ctx.user.id);
    return all.filter((a) => p.manages(ctx) || a.manager_id === Number(ctx.user.id) || (mine && a.status !== "draft")).map(T.withStage);
  },
};

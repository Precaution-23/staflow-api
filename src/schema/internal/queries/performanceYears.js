const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(g.GraphQLInt))),
  description: "Years with agreements you can see, newest first, always including this year.",
  async resolve(_, __, context) {
    const ctx = await context();
    const { Op } = require("sequelize");
    const where = p.manages(ctx) ? {} : { [Op.or]: [{ employee_id: ctx.user.id }, { manager_id: ctx.user.id }] };
    const rows = await models.PerformanceAgreement.findAll({ where, attributes: ["period_year"], group: ["period_year"] });
    const thisYear = Number(p.todayIn(ctx.company).substring(0, 4));
    return [...new Set([thisYear, ...rows.map((r) => r.period_year)])].sort((a, b) => b - a);
  },
};

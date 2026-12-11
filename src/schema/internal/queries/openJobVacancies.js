const { GraphQLNonNull, GraphQLString, GraphQLInt } = require("graphql");
const { Op } = require("sequelize");
const { sequelize, models } = require("../../../../database/models");
const { PaginatedPublicJobVacancyType } = require("../../types/hiring");
const tenancy = require("../../../utils/tenancy");
const { companyHas } = require("../../../helpers/plans");

const { JobVacancy } = models;

module.exports = {
  type: new GraphQLNonNull(PaginatedPublicJobVacancyType),
  description: "A company's open vacancies for its public careers page. No sign-in needed",
  args: {
    company: { type: new GraphQLNonNull(GraphQLString), description: "The company's slug" },
    search: { type: GraphQLString, description: "Matches title or location" },
    employment_type: { type: GraphQLString },
    workplace_type: { type: GraphQLString },
    offset: { type: GraphQLInt },
    limit: { type: GraphQLInt, description: "At most 50, default 20" },
  },
  async resolve(_, args) {
    const [[row]] = await sequelize.query("SELECT staflow_company_by_slug(:slug) AS id", {
      replacements: { slug: args.company },
    });
    // No careers page when the company's plan has no hiring
    if (!row?.id || !(await companyHas(row.id, "hiring"))) return { total: 0, vacancies: [] };
    return tenancy.switchTo({ companyId: row.id }, async () => {
      let where = JobVacancy.openWhere();
      if (args.employment_type && args.employment_type !== "all") where = { ...where, employment_type: args.employment_type };
      if (args.workplace_type && args.workplace_type !== "all") where = { ...where, workplace_type: args.workplace_type };
      if (args.search && args.search.trim()) {
        const term = `%${args.search.trim()}%`;
        where = { [Op.and]: [where, { [Op.or]: [{ title: { [Op.iLike]: term } }, { location: { [Op.iLike]: term } }] }] };
      }
      const limit = Math.min(Math.max(args.limit || 20, 1), 50);
      const { count: total, rows: vacancies } = await JobVacancy.findAndCountAll({
        where,
        order: [["published_at", "desc"]],
        offset: Math.max(args.offset || 0, 0),
        limit,
      });
      return { total, vacancies };
    });
  },
};

const { GraphQLNonNull, GraphQLString } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const { PublicJobVacancyType } = require("../../types/hiring");
const tenancy = require("../../../utils/tenancy");
const { companyHas } = require("../../../helpers/plans");

const { JobVacancy } = models;

module.exports = {
  type: PublicJobVacancyType,
  description: "One open vacancy by its link slug. Returns null if it is closed or doesn't exist. No sign-in needed",
  args: { slug: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { slug }) {
    const [[row]] = await sequelize.query("SELECT staflow_vacancy_company(:slug) AS id", { replacements: { slug } });
    // Not found when the company's plan has no hiring
    if (!row?.id || !(await companyHas(row.id, "hiring"))) return null;
    return tenancy.switchTo({ companyId: row.id }, () =>
      JobVacancy.findOne({ where: { ...JobVacancy.openWhere(), slug } })
    );
  },
};

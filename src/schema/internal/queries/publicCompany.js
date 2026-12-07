const { GraphQLNonNull, GraphQLString } = require("graphql");
const { PublicCompanyType } = require("../../types/company");
const tenancy = require("../../../utils/tenancy");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: PublicCompanyType,
  description: "A company's name and branding by its slug, for its sign-in page; null if there's none",
  args: { slug: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { slug }) {
    const [[row]] = await sequelize.query("SELECT staflow_company_by_slug(:slug) AS id", {
      replacements: { slug },
    });
    if (!row?.id) return null;
    return tenancy.switchTo({ companyId: row.id }, () => models.Company.findByPk(row.id));
  },
};

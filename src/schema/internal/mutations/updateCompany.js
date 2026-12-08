const {
  GraphQLNonNull,
  GraphQLString,
  GraphQLInt,
  GraphQLBoolean,
  GraphQLInputObjectType,
} = require("graphql");
const { CompanyType } = require("../../types/company");
const { checkCompanyChanges } = require("../../../helpers/companySettings");
const RequestError = require("../../../utils/RequestError");

// Fields that need company.branding; the rest need company.settings
const BRANDING = ["brand_color", "login_background", "welcome_message", "default_theme"];

const CompanyInput = new GraphQLInputObjectType({
  name: "CompanyInput",
  description: "Only the fields sent change; send null to clear one that can be empty",
  fields: {
    name: { type: GraphQLString },
    legal_name: { type: GraphQLString },
    slug: { type: GraphQLString, description: "Owner only: the sign-in link, staflow.app/<slug>" },
    country: { type: GraphQLString, description: "ISO code, e.g. GH" },
    timezone: { type: GraphQLString, description: "e.g. Africa/Accra" },
    currency: { type: GraphQLString, description: "e.g. GHS" },
    date_format: { type: GraphQLString, description: "DD/MM/YYYY, MM/DD/YYYY, YYYY-MM-DD or D MMM YYYY" },
    week_start: { type: GraphQLInt, description: "0 Sunday, 1 Monday, 6 Saturday" },
    brand_color: { type: GraphQLString, description: "#RRGGBB; darkened if white text isn't readable on it" },
    login_background: { type: GraphQLString, description: "dots_waves, waves, dots, grid, plain or photo" },
    welcome_message: { type: GraphQLString },
    default_theme: { type: GraphQLString, description: "light, dark or system" },
    employee_number_prefix: { type: GraphQLString },
    employee_number_padding: { type: GraphQLInt },
    employee_number_next: { type: GraphQLInt, description: "The number the next new person gets" },
    show_birthdays: { type: GraphQLBoolean },
    show_anniversaries: { type: GraphQLBoolean },
    email_footer: { type: GraphQLString },
    reply_to_email: { type: GraphQLString },
  },
});

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description: "Changes the company's details, region and preferences (company.settings) and branding (company.branding)",
  args: { input: { type: new GraphQLNonNull(CompanyInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    const sent = Object.keys(input);
    if (sent.some((f) => BRANDING.includes(f))) ctx.need("company.branding", "change branding");
    if (sent.some((f) => !BRANDING.includes(f))) ctx.need("company.settings", "change company settings");
    const { values, errors } = await checkCompanyChanges(ctx, input);
    if (errors.length) throw new RequestError(errors);
    return ctx.company.update(values);
  },
};

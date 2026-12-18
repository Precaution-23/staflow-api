const {
  GraphQLObjectType,
  GraphQLNonNull,
  GraphQLID,
  GraphQLInt,
  GraphQLString,
  GraphQLBoolean,
  GraphQLList,
} = require("graphql");
const { models } = require("../../../database/models");
const { FileType } = require("./files");
const { UserType } = require("./people");
const { modulesOf, currentPlan, inTrial, MODULE_KEYS } = require("../../helpers/plans");
const subscription = require("../../helpers/subscription");
const tenancy = require("../../utils/tenancy");

const file = (field) => ({
  type: FileType,
  resolve: (c) => (c[field] ? models.File.findByPk(c[field]) : null),
});
const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };

// What anyone may see about a company: enough to show its sign-in page
// and invitations in its colours
const brandingFields = () => ({
  name: nnStr,
  slug: nnStr,
  brand_color: nnStr,
  brand_color_dark: nnStr,
  logo: file("logo_file_id"),
  icon: file("icon_file_id"),
  favicon: file("favicon_file_id"),
  login_background: nnStr,
  login_photo: file("login_photo_file_id"),
  welcome_message: str,
  default_theme: nnStr,
});

const PublicCompanyType = new GraphQLObjectType({
  name: "PublicCompany",
  description: "A company's name and branding, for pages before sign-in",
  fields: brandingFields,
});

const UnpaidInvoiceType = new GraphQLObjectType({
  name: "UnpaidInvoice",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    number: nnStr,
    amount: { ...nnInt, description: "GHS" },
    due_on: nnStr,
    period_start: nnStr,
    period_end: nnStr,
  }),
});

const SubscriptionType = new GraphQLObjectType({
  name: "CompanySubscription",
  description: "Whether the company can use StaFlow today, and until when (helpers/subscription.js)",
  fields: () => ({
    active: { ...nnBool, description: "False once its free time, paid months or time to pay have run out" },
    ends_on: { ...str, description: "YYYY-MM-DD: the last day it can use StaFlow if nothing changes. Null once ended" },
    ending: { ...str, description: "What runs out on ends_on: trial, paid (its paid months) or unpaid (the time to pay an invoice)" },
    days_left: { ...nnInt, description: "Days from today to ends_on" },
    ended_on: { ...str, description: "YYYY-MM-DD: once ended, its last day" },
    unpaid_invoices: {
      type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(UnpaidInvoiceType))),
      description: "Plan invoices waiting to be paid. Only for the owner and those who manage company settings; empty for others",
    },
  }),
});

const CompanyType = new GraphQLObjectType({
  name: "Company",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    ...brandingFields(),
    legal_name: str,
    status: nnStr,
    trial_ends_at: { type: GraphQLString, resolve: (c) => c.trial_ends_at?.toISOString() ?? null },
    plan: { ...nnStr, description: "What it works on now (Complete during the trial): starter, growth or complete", resolve: (c) => currentPlan(c).key },
    in_trial: { ...nnBool, resolve: (c) => inTrial(c) },
    modules: {
      type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLString))),
      description: "The modules its plan opens (helpers/plans.js), in StaFlow's order",
      resolve: (c) => {
        const open = modulesOf(c);
        return MODULE_KEYS.filter((k) => open.has(k));
      },
    },
    setup_completed: { ...nnBool, resolve: (c) => !!c.setup_completed_at },
    subscription: {
      type: new GraphQLNonNull(SubscriptionType),
      async resolve(c, _, context) {
        const ctx = await context({ whileEnded: true }).catch(() => null);
        // Signing in: the session isn't in the request yet
        if (!ctx) return { ...(await tenancy.runAs({ companyId: c.id }, () => subscription.forCompany(c))), unpaid_invoices: [] };
        const seesBills = ctx.isOwner || ctx.can("company.settings");
        return { ...ctx.subscription, unpaid_invoices: seesBills ? ctx.subscription.unpaid_invoices : [] };
      },
    },
    country: nnStr,
    timezone: nnStr,
    currency: nnStr,
    date_format: nnStr,
    week_start: nnInt,
    employee_number_prefix: nnStr,
    employee_number_padding: nnInt,
    employee_number_next: { ...nnInt, description: "The number the next new person gets" },
    show_birthdays: nnBool,
    show_anniversaries: nnBool,
    email_footer: str,
    reply_to_email: str,
    requested_slug: { ...str, description: "The address the company asked the StaFlow team for, while they decide" },
    slug_requested_at: { type: GraphQLString, resolve: (c) => c.slug_requested_at?.toISOString() ?? null },
  }),
});

const AddressCheckType = new GraphQLObjectType({
  name: "AddressCheck",
  description: "Whether a company address (kente in kente.staflow.app) can be had",
  fields: () => ({
    address: { ...nnStr, description: "As it would be used: lowercase, trimmed" },
    available: nnBool,
    problem: { ...str, description: "Why not, when it can't" },
  }),
});

const SignUpAddressType = new GraphQLObjectType({
  name: "SignUpAddress",
  description: "The address a new company will get. Null address: the name's own are taken, so it picks one of the suggestions (or its own)",
  fields: () => ({
    company_name: nnStr,
    address: str,
    suggestions: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLString))) },
  }),
});

const AuthPayloadType = new GraphQLObjectType({
  name: "AuthPayload",
  description: "A session: send access_token as a Bearer token; swap refresh_token for a new session with refreshSession",
  fields: () => ({
    access_token: nnStr,
    refresh_token: nnStr,
    expires_in: { ...nnInt, description: "Seconds the access token works for" },
    user: { type: new GraphQLNonNull(UserType) },
    company: {
      type: new GraphQLNonNull(CompanyType),
      resolve: (p) => p.company ?? models.Company.findByPk(p.user.company_id),
    },
  }),
});

const BrandColorsType = new GraphQLObjectType({
  name: "BrandColors",
  fields: () => ({
    color: { ...nnStr, description: "What will be used: the chosen colour, darkened if white text wasn't readable on it" },
    dark: { ...nnStr, description: "The version used in dark mode" },
    adjusted: { ...nnBool, description: "The chosen colour was darkened" },
  }),
});

const BrandPresetType = new GraphQLObjectType({
  name: "BrandPreset",
  fields: () => ({ name: nnStr, color: nnStr }),
});

const InvitationType = new GraphQLObjectType({
  name: "Invitation",
  fields: () => ({
    email: nnStr,
    first_name: nnStr,
    last_name: nnStr,
    inviter_name: str,
    expired: { ...nnBool, description: "Ask HR for a new invitation" },
    company: { type: new GraphQLNonNull(PublicCompanyType) },
  }),
});

module.exports = {
  AddressCheckType,
  SignUpAddressType,
  PublicCompanyType,
  CompanyType,
  AuthPayloadType,
  BrandColorsType,
  BrandPresetType,
  InvitationType,
  GraphQLList,
};

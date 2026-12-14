const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLFloat, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { GraphQLJSONObject: GraphQLJSON } = require("graphql-type-json");
const { UserType } = require("./people");
const { CompensationType } = require("./pay");
const payroll = require("../../helpers/payroll");

// Payroll basics: tax tables, payroll details, pay items and the calculator

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const str = { type: GraphQLString };
const nnStr = { type: nn(GraphQLString) };
const nnBool = { type: nn(GraphQLBoolean) };
const amount = (field) => ({ type: nn(GraphQLFloat), resolve: (r) => Number(r[field] ?? 0) });
const ymd = (field) => ({ type: nn(GraphQLString), resolve: (r) => (r[field] instanceof Date ? r[field].toISOString().slice(0, 10) : `${r[field]}`.slice(0, 10)) });

const TaxTableType = new GraphQLObjectType({
  name: "TaxTable",
  description: "PAYE bands or SSNIT rates in force from a date",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    kind: { ...nnStr, description: payroll.KINDS.join(" | ") },
    effective_from: ymd("effective_from"),
    data: {
      type: nn(GraphQLJSON),
      description: "paye: { bands: [{ width, rate }] }, the last band's width null; ssnit: { employee_rate, employer_rate, tier1_rate, tier2_rate, ceiling }",
    },
    note: str,
    admin_name: str,
    updated_at: { ...nnStr, resolve: (r) => new Date(r.updatedAt).toISOString() },
  }),
});

const PayItemType = new GraphQLObjectType({
  name: "PayItem",
  description: "An allowance or deduction in the company's catalogue",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    name: nnStr,
    kind: { ...nnStr, description: payroll.ITEM_KINDS.join(" | ") },
    taxable: { ...nnBool, description: "Allowances: counted for PAYE" },
    reduces_tax: { ...nnBool, description: "Deductions: taken off before PAYE (e.g. a Tier 3 pension)" },
    amount_type: { ...nnStr, description: "fixed (GHS) | percent (of basic salary)" },
    default_amount: amount("default_amount"),
    active: nnBool,
  }),
});

const UserPayItemType = new GraphQLObjectType({
  name: "UserPayItem",
  description: "A pay item someone gets",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    amount: { ...amount("amount"), description: "GHS, or a percent of basic for a percent item" },
    note: str,
    item: { type: nn(PayItemType) },
  }),
});

const PayrollDetailsType = new GraphQLObjectType({
  name: "PayrollDetails",
  fields: () => ({
    on_payroll: nnBool,
    pays_ssnit: nnBool,
    payment_method: { ...nnStr, description: payroll.PAYMENT_METHODS.join(" | ") },
    momo_network: str,
    momo_number: str,
  }),
});

const PayrollProfileType = new GraphQLObjectType({
  name: "PayrollProfile",
  description: "The IDs and bank details on the person's profile",
  fields: () => Object.fromEntries(payroll.PROFILE_FIELDS.map((f) => [f, str])),
});

const PayrollPersonType = new GraphQLObjectType({
  name: "PayrollPerson",
  fields: () => ({
    user: { type: nn(UserType) },
    details: { type: nn(PayrollDetailsType) },
    profile: { type: nn(PayrollProfileType), resolve: (p) => p.profile ?? {} },
    salary: { type: CompensationType, description: "Their current pay in Pay and benefits" },
    basic: { type: GraphQLFloat, description: "Monthly basic salary in GHS; empty when their pay isn't a monthly GHS salary" },
    pay_items: { type: list(UserPayItemType) },
    issues: { type: list(GraphQLString), description: "What's missing before they can be paid" },
    ready: { ...nnBool, resolve: (p) => !p.details.on_payroll || p.issues.length === 0 },
  }),
});

const PayLineType = new GraphQLObjectType({
  name: "PayLine",
  fields: () => ({ name: nnStr, kind: nnStr, taxable: nnBool, reduces_tax: nnBool, amount: amount("amount") }),
});

const PayeBandType = new GraphQLObjectType({
  name: "PayeBand",
  fields: () => ({
    from: amount("from"),
    to: { type: GraphQLFloat, description: "Empty: no upper limit" },
    rate: amount("rate"),
    taxed: { ...amount("taxed"), description: "How much of the pay fell in this band" },
    tax: amount("tax"),
  }),
});

const MONEY = ["basic", "allowances", "non_taxable_allowances", "gross", "ssnit_base", "employee_ssnit", "employer_ssnit", "tier1", "tier2", "tax_relief", "taxable", "paye", "deductions", "net", "employer_cost"];

const PayBreakdownType = new GraphQLObjectType({
  name: "PayBreakdown",
  description: "A month's pay worked out, in GHS",
  fields: () => ({
    ...Object.fromEntries(MONEY.map((f) => [f, amount(f)])),
    paye_bands: { type: list(PayeBandType) },
    lines: { type: list(PayLineType) },
    paye_from: { ...nnStr, description: "When the PAYE bands used started" },
    ssnit_from: { ...nnStr, description: "When the SSNIT rates used started" },
  }),
});

const PayCalcItemInput = new GraphQLInputObjectType({
  name: "PayCalcItemInput",
  fields: {
    name: str,
    kind: { type: nn(GraphQLString), description: "allowance | deduction" },
    taxable: { type: GraphQLBoolean, description: "Allowances; true if not sent" },
    reduces_tax: { type: GraphQLBoolean },
    amount_type: { type: GraphQLString, description: "fixed (default) | percent" },
    amount: { type: nn(GraphQLFloat) },
  },
});

const PayCalcInput = new GraphQLInputObjectType({
  name: "PayCalcInput",
  fields: {
    basic: { type: nn(GraphQLFloat), description: "Monthly basic salary, GHS" },
    pays_ssnit: { type: GraphQLBoolean, description: "true if not sent" },
    items: { type: new GraphQLList(nn(PayCalcItemInput)) },
    date: { type: GraphQLString, description: "Use the rates in force on this date (YYYY-MM-DD); today if not sent" },
  },
});

const PayItemInput = new GraphQLInputObjectType({
  name: "PayItemInput",
  fields: {
    name: str,
    kind: { type: GraphQLString, description: "allowance | deduction; only when adding" },
    taxable: { type: GraphQLBoolean },
    reduces_tax: { type: GraphQLBoolean },
    amount_type: str,
    default_amount: { type: GraphQLFloat },
    active: { type: GraphQLBoolean },
  },
});

const PayrollDetailsInput = new GraphQLInputObjectType({
  name: "PayrollDetailsInput",
  fields: {
    on_payroll: { type: GraphQLBoolean },
    pays_ssnit: { type: GraphQLBoolean },
    payment_method: str,
    momo_network: str,
    momo_number: str,
    ...Object.fromEntries(payroll.PROFILE_FIELDS.map((f) => [f, str])),
  },
});

const TaxTableInput = new GraphQLInputObjectType({
  name: "TaxTableInput",
  fields: {
    kind: { type: GraphQLString, description: "paye | ssnit; only when adding" },
    effective_from: str,
    data: { type: GraphQLJSON },
    note: str,
  },
});

module.exports = {
  TaxTableType,
  PayItemType,
  UserPayItemType,
  PayrollPersonType,
  PayBreakdownType,
  PayCalcInput,
  PayItemInput,
  PayrollDetailsInput,
  TaxTableInput,
};

const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLFloat, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { GraphQLJSONObject: GraphQLJSON } = require("graphql-type-json");
const { UserType } = require("./people");
const { CompensationType } = require("./pay");
const payroll = require("../../helpers/payroll");
const payRuns = require("../../helpers/payRuns");
const { models } = require("../../../database/models");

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

// ---------------------------------------------------------------------------
// Pay runs
// ---------------------------------------------------------------------------

const userById = (field) => ({ type: UserType, resolve: (r) => (r[field] ? models.User.findByPk(r[field]) : null) });
const iso = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });
const nnInt = { type: nn(GraphQLInt) };
const ymdOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));

const PayrollSettingsType = new GraphQLObjectType({
  name: "PayrollSettings",
  fields: () => ({
    second_approver: { ...userById("second_approver_id"), description: "Gives every pay run its final approval, after HR's; empty: HR's approval is enough" },
  }),
});

const PayRunItemType = new GraphQLObjectType({
  name: "PayRunItem",
  description: "An allowance or deduction in someone's pay for the run",
  fields: () => ({
    pay_item_id: { type: GraphQLID, description: "Empty for a one-off" },
    name: nnStr,
    kind: nnStr,
    taxable: nnBool,
    reduces_tax: nnBool,
    amount_type: nnStr,
    amount: { ...amount("amount"), description: "GHS (prorated for joiners and leavers), or a percent of basic" },
  }),
});

const PayRunDetailsType = new GraphQLObjectType({
  name: "PayRunDetails",
  description: "How they're paid and their IDs, copied into the run (again when it's approved)",
  fields: () => ({
    name: str,
    employee_number: str,
    job_title: str,
    start_date: str,
    last_day: str,
    ...Object.fromEntries(["payment_method", "momo_network", "momo_number", ...payroll.PROFILE_FIELDS].map((f) => [f, str])),
  }),
});

const PayRunLineType = new GraphQLObjectType({
  name: "PayRunLine",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    user: { type: nn(UserType), resolve: (l) => l.user ?? models.User.findByPk(l.user_id) },
    included: { ...nnBool, description: "false: left out of this run" },
    days_paid: nnInt,
    days_in_month: nnInt,
    monthly_basic: { type: GraphQLFloat, resolve: (l) => (l.monthly_basic == null ? null : Number(l.monthly_basic)), description: "Their monthly salary; empty when it isn't a monthly GHS salary" },
    basic: amount("basic"),
    pays_ssnit: nnBool,
    items: { type: list(PayRunItemType) },
    ...Object.fromEntries(payRuns.MONEY.map((f) => [f, amount(f)])),
    worked_out: { ...nnBool, resolve: (l) => !!l.breakdown, description: "false: no basic salary yet, so nothing is worked out" },
    breakdown: { type: PayBreakdownType },
    details: { type: nn(PayRunDetailsType) },
    issues: { type: list(GraphQLString) },
    edited: { ...nnBool, description: "HR changed basic or items in this run" },
    note: str,
  }),
});

const PayRunTotalsType = new GraphQLObjectType({
  name: "PayRunTotals",
  description: "The run's totals, of the people paid",
  fields: () => ({
    people: nnInt,
    left_out: nnInt,
    warnings: { ...nnInt, description: "People paid with something missing (IDs, bank)" },
    not_worked_out: { ...nnInt, description: "People paid with no basic salary yet" },
    ...Object.fromEntries(payRuns.MONEY.map((f) => [f, amount(f)])),
  }),
});

const PayRunEventType = new GraphQLObjectType({
  name: "PayRunEvent",
  fields: () => ({
    at: nnStr,
    name: str,
    action: { ...nnStr, description: "started | refreshed | submitted | first_approved | approved | sent_back" },
    note: str,
  }),
});

const PayRunType = new GraphQLObjectType({
  name: "PayRun",
  description: "A month's pay: draft → review → second_approval (when the company has a second approver) → approved, then locked",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    period: { ...ymd("period"), description: "The month's first day" },
    pay_date: ymd("pay_date"),
    status: { ...nnStr, description: payRuns.STATUSES.join(" | ") },
    paye_from: { ...nnStr, resolve: (r) => r.paye_table.effective_from, description: "When the PAYE bands used started" },
    ssnit_from: { ...nnStr, resolve: (r) => r.ssnit_table.effective_from },
    second_approver: userById("second_approver_id"),
    created_by: userById("created_by"),
    submitted_by: userById("submitted_by"),
    submitted_at: iso("submitted_at"),
    approved_by: { ...userById("approved_by"), description: "HR's approval" },
    approved_at: iso("approved_at"),
    second_approved_by: userById("second_approved_by"),
    second_approved_at: iso("second_approved_at"),
    history: { type: list(PayRunEventType) },
    totals: { type: nn(PayRunTotalsType), resolve: async (r) => (await payRuns.totalsFor([r.id])).get(r.id) },
    lines: { type: list(PayRunLineType), resolve: (r) => payRuns.lines(r.id) },
    actions: {
      type: list(GraphQLString),
      description: "What you can do: edit, submit, delete, approve, send_back",
      resolve: async (r, _, context) => payRuns.actionsFor(await context(), r),
    },
  }),
});

const PayRunItemInput = new GraphQLInputObjectType({
  name: "PayRunItemInput",
  fields: {
    pay_item_id: { type: GraphQLID, description: "Empty for a one-off" },
    name: str,
    kind: { type: nn(GraphQLString), description: "allowance | deduction" },
    taxable: { type: GraphQLBoolean },
    reduces_tax: { type: GraphQLBoolean },
    amount_type: str,
    amount: { type: nn(GraphQLFloat) },
  },
});

const PayRunLineInput = new GraphQLInputObjectType({
  name: "PayRunLineInput",
  description: "Only the fields sent change",
  fields: {
    included: { type: GraphQLBoolean },
    basic: { type: GraphQLFloat, description: "Basic for this run, GHS" },
    items: { type: new GraphQLList(nn(PayRunItemInput)), description: "All their items for this run" },
    note: str,
  },
});

// ---------------------------------------------------------------------------
// Payslips and schedules
// ---------------------------------------------------------------------------

const PayslipType = new GraphQLObjectType({
  name: "Payslip",
  description: "Someone's pay in an approved pay run",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    period: { ...nnStr, resolve: (l) => ymdOf(l.run.period), description: "The month's first day" },
    pay_date: { ...nnStr, resolve: (l) => ymdOf(l.run.pay_date) },
    pay_run_id: { type: nn(GraphQLID) },
    user: { type: nn(UserType), resolve: (l) => l.user ?? models.User.findByPk(l.user_id) },
    days_paid: nnInt,
    days_in_month: nnInt,
    gross: amount("gross"),
    net: amount("net"),
    paye: amount("paye"),
    employee_ssnit: amount("employee_ssnit"),
    breakdown: { type: nn(PayBreakdownType) },
    details: { type: nn(PayRunDetailsType) },
  }),
});

const FileDownloadType = new GraphQLObjectType({
  name: "FileDownload",
  fields: () => ({ filename: nnStr, content: { ...nnStr, description: "base64" } }),
});

const PayrollScheduleType = new GraphQLObjectType({
  name: "PayrollSchedule",
  description: "A list made from an approved pay run, as rows for a CSV or an Excel sheet; a CSV's last row is the total",
  fields: () => ({
    title: nnStr,
    filename: nnStr,
    header: { type: list(GraphQLString) },
    rows: { type: nn(new GraphQLList(list(GraphQLString))) },
    missing: { ...nnInt, description: "Rows missing a detail the bank, SSNIT or GRA needs" },
    sheet: { type: GraphQLString, description: "For an Excel list (the filename ends .xlsx): the sheet's name" },
    money_columns: { type: new GraphQLList(GraphQLInt), description: "For an Excel list: the columns (from 0) holding amounts" },
  }),
});

module.exports = {
  PayslipType,
  FileDownloadType,
  PayrollScheduleType,
  PayrollSettingsType,
  PayRunType,
  PayRunLineType,
  PayRunLineInput,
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

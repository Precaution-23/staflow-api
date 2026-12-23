// 👉 Plans and modules
//
// A company pays for a plan; each plan opens a set of modules. A module that
// isn't in the company's plan disappears: its permissions are taken out of
// everyone's (src/context.js), its API fields refuse (wrapFields below), its
// daily emails stop (src/jobs/daily.js) and the web app hides it. Nothing is
// deleted, so moving up a plan brings everything back.
//
// While a new company's trial runs it has every module (Complete).

const MODULES = [
  { key: "people", title: "People and profiles", description: "Directory, profiles, departments, roles and the dashboard" },
  { key: "time_off", title: "Time off", description: "Requests, approvals, balances, Who's off and reminders" },
  { key: "attendance", title: "Attendance", description: "Clocking in and out, lateness, absences and timesheets" },
  { key: "documents", title: "Documents", description: "Company documents, personal documents and expiry reminders" },
  { key: "announcements", title: "Announcements", description: "Company news, pinned posts and who has read them" },
  { key: "joining", title: "Onboarding and offboarding", description: "Checklists for joiners and leavers, from reusable templates" },
  { key: "signing", title: "Documents to sign", description: "Fill-in and sign PDFs, with staff and people outside the company" },
  { key: "reports", title: "Reports", description: "Headcount, joiners and leavers, time off and more" },
  { key: "hiring", title: "Hiring and careers site", description: "Job openings, candidates, interviews, evaluations and offers" },
  { key: "performance", title: "Performance", description: "Objectives, mid-year and year-end reviews, improvement plans" },
  { key: "pay", title: "Pay and benefits", description: "Pay history, pay fields and benefits" },
  { key: "payroll", title: "Payroll", description: "PAYE and SSNIT worked out, allowances and deductions, pay runs and payslips" },
  { key: "surveys", title: "Surveys", description: "Pulse, eNPS and anonymous surveys" },
];
const MODULE_KEYS = MODULES.map((m) => m.key);

// Prices are per active person a month, in GHS, invoiced for 1 to 12
// months at a time at the same price (helpers/invoices.js). Every plan
// covers at least INCLUDED_PEOPLE people, so the least a company pays is
// INCLUDED_PEOPLE × the price.
const INCLUDED_PEOPLE = 20;

const STARTER = ["people", "time_off", "documents", "announcements"];
const GROWTH = [...STARTER, "attendance", "joining", "signing", "reports"];
const PLANS = [
  { key: "starter", name: "Starter", price: 15, modules: STARTER, summary: "Leave, records and documents in one place" },
  { key: "growth", name: "Growth", price: 30, modules: GROWTH, summary: "For companies that onboard often and sign lots of paperwork" },
  { key: "complete", name: "Complete", price: 45, modules: MODULE_KEYS, summary: "The whole employee journey, from job post to last day" },
];
const PLAN_KEYS = PLANS.map((p) => p.key);
const planOf = (key) => PLANS.find((p) => p.key === key) ?? PLANS[0];

// A plan with its included people and the least a month costs, for the API
const withMinimum = (p) => ({ ...p, included_people: INCLUDED_PEOPLE, minimum: INCLUDED_PEOPLE * p.price });

const TRIAL_PLAN = "complete";

// Larger teams pay less on their yearly invoice (as the pricing page says):
// 10% off from 101 active people, 20% off from 251
const discountPercent = (activePeople) => (activePeople >= 251 ? 20 : activePeople >= 101 ? 10 : 0);

// True while a new company's free trial runs
const inTrial = (company, now = new Date()) =>
  company.status === "trial" && !!company.trial_ends_at && new Date(company.trial_ends_at) > now;

// The plan a company works on now: Complete during its trial
const currentPlan = (company, now = new Date()) => planOf(inTrial(company, now) ? TRIAL_PLAN : company.plan);

const modulesOf = (company, now) => new Set(currentPlan(company, now).modules);

// What a month costs for this many active people
const monthlyCost = (plan, activePeople) => {
  const p = planOf(plan.key ?? plan);
  const billed = Math.max(activePeople, INCLUDED_PEOPLE);
  return { billed_people: billed, amount: billed * p.price };
};

// The module each permission belongs to; any other is always on
const PERMISSION_MODULE = {
  "timeoff.settings": "time_off",
  "timeoff.approve_all": "time_off",
  "timeoff.manage": "time_off",
  "documents.manage": "documents",
  "documents.people": "documents",
  "signing.send": "signing",
  "hiring.manage": "hiring",
  "onboarding.manage": "joining",
  "offboarding.manage": "joining",
  "performance.manage": "performance",
  "pay.manage": "pay",
  "payroll.manage": "payroll",
  "announcements.manage": "announcements",
  "reports.view": "reports",
  "surveys.manage": "surveys",
  "attendance.settings": "attendance",
  "attendance.manage": "attendance",
};

// Takes out the permissions of modules the company doesn't have
const permissionsIn = (permissions, modules) => permissions.filter((p) => !PERMISSION_MODULE[p] || modules.has(PERMISSION_MODULE[p]));

// 👉 Which module each API field belongs to, by its name. The first rule
// that matches wins; a field no rule matches is part of "people" (always
// on). test/plans.test.js lists every field's module, so a new field
// that lands in the wrong one shows up there.
const FIELD_RULES = [
  // Onboarding uses signing templates and documents for its tasks
  ["joining", /onboarding|offboarding/i],
  ["signing", /signing|signature/i],
  ["hiring", /jobvacanc|jobapplication|evaluationform|evaluationoption|aiscreening/i],
  ["performance", /performance|improvementplan|objective|companyvalues/i],
  ["payroll", /payroll|payitem|taxtable|payslip/i],
  ["pay", /compensation|benefit|payoverview/i],
  ["announcements", /announcement/i],
  ["surveys", /survey/i],
  ["reports", /^reports?$|^reportsoverview$|^reportpdf$/i],
  ["attendance", /attendance|^clock(in|out)$/i],
  ["time_off", /timeoff|whoisoff|publicholiday/i],
  ["documents", /document/i],
];

const moduleOfField = (name) => FIELD_RULES.find(([, re]) => re.test(name))?.[0] ?? "people";

// Fields anyone can use without signing in. They find their company on the
// way, so they check the module themselves (careers pages, outside signers).
const PUBLIC_FIELDS = new Set([
  "openJobVacancies",
  "openJobVacancy",
  "applyForJobVacancy",
  "outsideSigning",
  "outsideSigningDocument",
  "sendOutsideSigningCode",
  "verifyOutsideSigningCode",
  "submitOutsideSigning",
  "declineOutsideSigning",
]);

const moduleTitle = (key) => MODULES.find((m) => m.key === key)?.title ?? key;

class NotInPlanError extends Error {
  constructor(module) {
    super(`${moduleTitle(module)} isn't part of your company's StaFlow plan`);
    this.code = "NOT_IN_PLAN";
    this.module = module;
  }
}

// The company's modules for this request, looked up once per request
async function requestModules() {
  const tenancy = require("../utils/tenancy");
  const store = tenancy.current();
  if (!store?.companyId) return null;
  if (store.modules) return store.modules;
  // Several fields of one query ask at the same moment: they share the look-up
  const id = store.companyId;
  if (store.asking?.id !== id) {
    const { models } = require("../../database/models");
    store.asking = { id, answer: models.Company.findByPk(id).then((c) => (c ? modulesOf(c) : new Set())) };
  }
  const modules = await store.asking.answer;
  return (store.modules ??= modules);
}

// Throws unless the request's company has the module (no company: public,
// the field checks itself)
async function needModule(module) {
  if (module === "people") return;
  const modules = await requestModules();
  if (modules && !modules.has(module)) throw new NotInPlanError(module);
}

// For public fields once they know the company: false when its plan
// doesn't have the module, it's suspended or its subscription has ended
async function companyHas(companyId, module) {
  const { models } = require("../../database/models");
  const tenancy = require("../utils/tenancy");
  const subscription = require("./subscription");
  return tenancy.runAs({ companyId }, async () => {
    const company = await models.Company.findByPk(companyId);
    if (!company || company.status === "suspended" || !modulesOf(company).has(module)) return false;
    // Nothing public once its subscription has ended (helpers/subscription.js)
    return (await subscription.forCompany(company)).active;
  });
}

// Puts the module check in front of each field's resolver
function wrapFields(fields) {
  for (const [name, field] of Object.entries(fields)) {
    const module = moduleOfField(name);
    if (module === "people" || PUBLIC_FIELDS.has(name) || !field.resolve) continue;
    const resolve = field.resolve;
    field.resolve = async (...args) => {
      await needModule(module);
      return resolve(...args);
    };
  }
  return fields;
}

module.exports = {
  MODULES,
  MODULE_KEYS,
  PLANS,
  PLAN_KEYS,
  INCLUDED_PEOPLE,
  TRIAL_PLAN,
  planOf,
  withMinimum,
  inTrial,
  currentPlan,
  modulesOf,
  monthlyCost,
  discountPercent,
  PERMISSION_MODULE,
  permissionsIn,
  moduleOfField,
  PUBLIC_FIELDS,
  NotInPlanError,
  needModule,
  companyHas,
  wrapFields,
};

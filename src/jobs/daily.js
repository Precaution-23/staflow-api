const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const { modulesOf } = require("../helpers/plans");
const timeOff = require("./timeOff");
const attendance = require("./attendance");
const documents = require("./documents");
const signing = require("./signing");
const onboarding = require("./onboarding");
const performance = require("./performance");
const surveys = require("./surveys");
const billing = require("../helpers/billing");
const subscription = require("../helpers/subscription");

// Each company's daily emails, at 8am its time. Called hourly: runs every
// company where it has just turned 8am, for its local date.
const HOUR = 8;
// Each runs only for companies whose plan has its module
const FEATURES = [
  ["Time off", "time_off", timeOff.runDaily],
  ["Attendance", "attendance", attendance.runDaily],
  ["Documents", "documents", documents.runDaily],
  ["Signing", "signing", signing.runDaily],
  ["Onboarding", "joining", onboarding.runDaily],
  ["Performance", "performance", performance.runDaily],
  ["Surveys", "surveys", surveys.runDaily],
];

async function dailyRun(now = new Date()) {
  const companies = await sequelize.query("SELECT * FROM staflow_job_companies()", { type: sequelize.QueryTypes.SELECT });
  for (const c of companies) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: c.timezone, hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(now)
        .map((p) => [p.type, p.value]),
    );
    if (Number(parts.hour) !== HOUR) continue;
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    const company = await tenancy.runAs({ companyId: c.id }, () => models.Company.findByPk(c.id));
    if (!company || company.status === "suspended") continue;
    // Reminders that the subscription is ending; none of the rest once it has
    const standing = await tenancy
      .runAs({ companyId: c.id }, () => subscription.runDaily(company, today))
      .catch((e) => console.error(`Subscription reminders failed for company ${c.id}`, e));
    if (standing && !standing.active) continue;
    const modules = modulesOf(company);
    for (const [name, module, run] of FEATURES) {
      if (!modules.has(module)) continue;
      await run(c.id, today).catch((e) => console.error(`${name} jobs failed for company ${c.id}`, e));
    }
    // Every plan: the quarterly check of its invoice against the team
    await tenancy
      .runAs({ companyId: c.id }, () => billing.runDaily(today))
      .catch((e) => console.error(`Billing checks failed for company ${c.id}`, e));
  }
}

module.exports = { dailyRun };

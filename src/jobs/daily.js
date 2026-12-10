const { sequelize } = require("../../database/models");
const timeOff = require("./timeOff");
const documents = require("./documents");
const signing = require("./signing");
const onboarding = require("./onboarding");
const performance = require("./performance");
const surveys = require("./surveys");

// Each company's daily emails, at 8am its time. Called hourly: runs every
// company where it has just turned 8am, for its local date.
const HOUR = 8;
const FEATURES = [
  ["Time off", timeOff.runDaily],
  ["Documents", documents.runDaily],
  ["Signing", signing.runDaily],
  ["Onboarding", onboarding.runDaily],
  ["Performance", performance.runDaily],
  ["Surveys", surveys.runDaily],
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
    for (const [name, run] of FEATURES) {
      await run(c.id, today).catch((e) => console.error(`${name} jobs failed for company ${c.id}`, e));
    }
  }
}

module.exports = { dailyRun };

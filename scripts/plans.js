// The StaFlow team's plan tool (until the admin console exists):
//
//   npm run plans                                   every company, its plan and this month's bill
//   npm run plans -- set <company-slug> <plan>      starter, growth or complete; ends any trial
//   npm run plans -- set <slug> <plan> --free-until 2027-03-31
//                                                   a pilot: nothing to pay until that date
//   npm run plans -- trial <slug> <days>            gives (or extends) a Complete trial
//
// Setting a plan also clears the company's pending request for one.
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const { PLAN_KEYS, planOf, currentPlan, inTrial, monthlyCost } = require("../src/helpers/plans");

const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");

async function list() {
  const rows = await sequelize.query("SELECT * FROM staflow_plan_companies()", { type: sequelize.QueryTypes.SELECT });
  if (!rows.length) return console.log("No companies yet.");
  let total = 0;
  const table = rows.map((r) => {
    const people = Number(r.active_people);
    const cost = monthlyCost(planOf(r.plan), people);
    const trial = inTrial(r);
    const free = r.free_until && new Date(r.free_until) >= new Date(day(new Date()));
    const due = trial || free || r.status === "suspended" ? 0 : cost.amount;
    total += due;
    return {
      company: r.name,
      slug: r.slug,
      plan: planOf(r.plan).name,
      "working on": currentPlan(r).name,
      trial: trial ? `until ${day(r.trial_ends_at)}` : "",
      "free until": day(r.free_until),
      people,
      "GH₵ a month": cost.amount,
      "due this month": due,
      requested: r.requested_plan ? `${planOf(r.requested_plan).name} (${day(r.plan_requested_at)})` : "",
    };
  });
  console.table(table);
  console.log(`Due this month: GH₵${total.toLocaleString("en-GB")}`);
}

async function companyBySlug(slug) {
  const [[row]] = await sequelize.query("SELECT staflow_company_by_slug(:slug) AS id", { replacements: { slug } });
  if (!row?.id) throw new Error(`No company with the link "${slug}"`);
  return row.id;
}

async function set(slug, plan, freeUntil) {
  if (!PLAN_KEYS.includes(plan)) throw new Error(`Plan must be one of: ${PLAN_KEYS.join(", ")}`);
  if (freeUntil && !/^\d{4}-\d{2}-\d{2}$/.test(freeUntil)) throw new Error("--free-until takes a date like 2027-03-31");
  const id = await companyBySlug(slug);
  await tenancy.runAs({ companyId: id }, async () => {
    const company = await models.Company.findByPk(id);
    await company.update({
      plan,
      status: company.status === "suspended" ? "suspended" : "active",
      requested_plan: null,
      plan_requested_at: null,
      ...(freeUntil ? { free_until: freeUntil } : {}),
    });
    console.log(`${company.name} is now on ${planOf(plan).name}${freeUntil ? `, free until ${freeUntil}` : ""}.`);
  });
}

async function trial(slug, days) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error("Give the trial's length in days, e.g. 30");
  const id = await companyBySlug(slug);
  await tenancy.runAs({ companyId: id }, async () => {
    const company = await models.Company.findByPk(id);
    await company.update({ status: "trial", trial_ends_at: new Date(Date.now() + n * 86400000) });
    console.log(`${company.name} has Complete until ${day(company.trial_ends_at)}.`);
  });
}

(async () => {
  const [command, ...args] = process.argv.slice(2);
  const flag = args.indexOf("--free-until");
  const freeUntil = flag >= 0 ? args[flag + 1] : null;
  if (!command || command === "list") await list();
  else if (command === "set") await set(args[0], args[1], freeUntil);
  else if (command === "trial") await trial(args[0], args[1]);
  else throw new Error(`Unknown command "${command}". Use list, set or trial`);
})()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());

const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const { modulesOf } = require("../helpers/plans");
const subscription = require("../helpers/subscription");
const a = require("../helpers/attendance");
const { cells } = require("../helpers/attendanceTeam");
const { push } = require("../helpers/push");

// Reminds people who asked for it (users.push_clock):
// - when work starts, if they haven't clocked in and are expected in today
//   (not on leave, a public holiday or a day off)
// - once work is over and the grace minutes have passed, if they're still
//   clocked in
//
// Called every EVERY minutes; each company's work hours fall in one call a
// day, so nobody is reminded twice and nothing needs recording.
const EVERY = 5;
const LAST = 24 * 60 - EVERY;

// Is `minute` of the day in the few minutes up to this call?
const isDue = (minute, now) => {
  const slot = Math.floor(now / EVERY) * EVERY;
  const at = Math.min(minute, LAST);
  return at <= slot && at > slot - EVERY;
};

async function remindCompany({ id, timezone }, now) {
  // Most companies stop at one of these two
  const users = await models.User.findAll({ where: { push_clock: true, status: "active" } });
  if (!users.length) return;
  const { config } = await a.rules();
  const { date, minutes } = a.local(now, { timezone });
  const starting = isDue(a.minutesOf(config.start_time), minutes);
  const over = isDue(a.minutesOf(config.end_time) + config.grace_minutes, minutes);
  if (!starting && !over) return;

  const company = await models.Company.findByPk(id);
  if (!company || !modulesOf(company).has("attendance")) return;
  if (!(await subscription.forCompany(company)).active) return;

  const { byUser } = await cells(users, company, { from: date, to: date }, now);
  const who = (fn) => users.map((u) => u.id).filter((uid) => fn(byUser.get(Number(uid))[0]));
  if (starting) {
    await push(who((day) => day.status === "not_in"), "clock", { title: "Time to clock in", body: "You haven't clocked in yet today.", url: "/attendance" });
  }
  if (over) {
    await push(who((day) => day.open), "clock", { title: "Still clocked in", body: "Clock out when you finish work.", url: "/attendance" });
  }
}

async function run(now = new Date()) {
  const companies = await sequelize.query("SELECT * FROM staflow_job_companies()", { type: sequelize.QueryTypes.SELECT });
  for (const c of companies) {
    await tenancy
      .runAs({ companyId: c.id }, () => remindCompany(c, now))
      .catch((e) => console.error(`Clock reminders failed for company ${c.id}`, e));
  }
}

module.exports = { run, EVERY };

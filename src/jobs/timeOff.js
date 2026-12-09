const moment = require("moment");
const { Op } = require("sequelize");
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const { sendEmail, escapeHtml, webUrl } = require("../helpers/email");
const t = require("../helpers/timeOff");

// Time off's daily emails, per company. Each function runs as one company
// for one local date, so they can be run by hand (and tested) for any day.
// Running one twice on the same day sends twice: dailyRun() below is called
// hourly and runs a company's jobs once, in the hour it turns 8am there.

const { TimeOffRequest, EmployeeProfile, User, Company } = models;
const FMT = "YYYY-MM-DD";
const list = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;

// Pending requests get a reminder this many days after they were made
const REMIND_AFTER_DAYS = [2, 5, 10];
// People get a reminder this many days before their leave year ends
const UNUSED_BEFORE_DAYS = [30, 7];
const HOUR = 8;

const line = (r) =>
  `<strong>${escapeHtml(r.user.fullName())}</strong>: ${escapeHtml(r.type.name)}, ${escapeHtml(t.whenText(r))} (${t.formatDays(r.days)})`;

// Days since a request was made, by the company's calendar
const ageOf = (r, today, timezone) =>
  moment(today, FMT).diff(moment(new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(r.createdAt), FMT), "days");

/**
 * Reminds whoever decides a request (the HR queue when nobody) 2, 5 and 10
 * days after it was made: one email each, listing them.
 */
async function remindApprovers(company, today) {
  const pending = await TimeOffRequest.findAll({
    where: { status: "pending" },
    include: [{ association: "type" }, { association: "user" }],
    order: [["start_date", "ASC"]],
  });
  const due = pending.filter((r) => REMIND_AFTER_DAYS.includes(ageOf(r, today, company.timezone)));
  const groups = new Map();
  for (const r of due) groups.set(r.approver_id ?? "hr", [...(groups.get(r.approver_id ?? "hr") ?? []), r]);

  let sent = 0;
  const hr = groups.has("hr") ? await t.hrPeople() : [];
  for (const [approverId, requests] of groups) {
    const approver = approverId === "hr" ? null : await User.findByPk(approverId);
    const to = approver ? (approver.status === "active" ? [approver] : hr.length ? hr : await t.hrPeople()) : hr;
    const lines = requests.map((r) => `${line(r)}, waiting ${ageOf(r, today, company.timezone)} days`);
    for (const u of to) {
      await sendEmail(company, u.email, "timeOffApprovalReminder", {
        recipient: u.first_name,
        count: `${requests.length} time off ${requests.length === 1 ? "request is" : "requests are"}`,
        requests_html: list(lines),
        button: { label: "Review requests", url: webUrl("/time-off/approvals") },
      });
      sent += 1;
    }
  }
  return { requests: due.length, emails: sent };
}

/**
 * HR's Monday digest: who's off this week, and how many requests wait in
 * the HR queue. Nothing to say, no email.
 */
async function weeklyDigest(company, today) {
  const start = moment(today, FMT).startOf("isoWeek");
  const end = start.clone().endOf("isoWeek");
  const [off, queue] = await Promise.all([
    TimeOffRequest.findAll({
      where: { status: "approved", start_date: { [Op.lte]: end.format(FMT) }, end_date: { [Op.gte]: start.format(FMT) } },
      include: [{ association: "type" }, { association: "user", where: { status: { [Op.ne]: "disabled" } } }],
      order: [["start_date", "ASC"]],
    }),
    TimeOffRequest.count({ where: { status: "pending", approver_id: null } }),
  ]);
  if (!off.length && !queue) return { off: 0, emails: 0 };
  const to = await t.hrPeople();
  for (const u of to) {
    await sendEmail(company, u.email, "timeOffWeeklyDigest", {
      recipient: u.first_name,
      week: `${start.format("D MMM")} to ${end.format("D MMM YYYY")}`,
      week_short: start.format("D MMM"),
      off_html: off.length ? list(off.map(line)) : "<p>Nobody has approved time off this week.</p>",
      queue_html: queue
        ? `<p>${queue} ${queue === 1 ? "request is" : "requests are"} waiting for HR to decide.</p>`
        : "",
      button: { label: queue ? "Review requests" : "Open who's off", url: webUrl(queue ? "/time-off/approvals" : "/time-off/calendar") },
    });
  }
  return { off: off.length, emails: to.length };
}

/**
 * Tells people 30 and 7 days before their leave year ends when they still
 * have days of a type marked "remind about unused days". Nothing carries
 * over, so this is their chance to book it.
 */
async function remindUnused(company, today) {
  const s = await t.settings();
  const users = await User.findAll({
    where: { status: "active" },
    include: [{ model: EmployeeProfile, as: "profile", required: false, attributes: ["start_date"] }],
  });
  let sent = 0;
  for (const u of users) {
    const year = t.leaveYear(s.leave_year, u.profile?.start_date ?? null, today);
    if (!year) continue;
    if (!UNUSED_BEFORE_DAYS.includes(moment(year.end, FMT).diff(moment(today, FMT), "days"))) continue;
    const { balances } = await t.balancesFor(u.id, today);
    const unused = balances.filter((b) => b.type.remind_unused && b.available > 0);
    if (!unused.length) continue;
    await sendEmail(company, u.email, "timeOffUnusedReminder", {
      first_name: u.first_name,
      year_end: t.longDate(year.end),
      reset: t.longDate(moment(year.end, FMT).add(1, "day").format(FMT)),
      unused_html: list(unused.map((b) => `<strong>${t.formatDays(b.available)}</strong> of ${escapeHtml(b.type.name)} leave`)),
      button: { label: "Book time off", url: webUrl("/time-off") },
    });
    sent += 1;
  }
  return { emails: sent };
}

/**
 * Every 1 November: reminds HR to add next year's moving holidays,
 * listing this year's one-offs as a guide.
 */
async function remindHolidays(company, today) {
  const year = Number(today.slice(0, 4));
  const next = year + 1;
  const oneOffs = (await t.holidaysBetween(`${year}-01-01`, `${year}-12-31`)).filter((h) => !h.recurring);
  const nextOneOffs = (await t.holidaysBetween(`${next}-01-01`, `${next}-12-31`)).filter((h) => !h.recurring);
  const names = (hs) => list(hs.map((h) => `${escapeHtml(h.name)}: ${t.longDate(h.date)}`));
  const users = await User.findAll({ where: { status: "active" } });
  const to = [];
  for (const u of users) if ((await u.permissions()).includes("timeoff.settings")) to.push(u);
  for (const u of to) {
    await sendEmail(company, u.email, "timeOffHolidayReminder", {
      recipient: u.first_name,
      year: `${year}`,
      next: `${next}`,
      this_year_html: oneOffs.length ? names(oneOffs) : "<p>None were added.</p>",
      next_year_html: nextOneOffs.length
        ? `<p>Already added for ${next}:</p>${names(nextOneOffs)}`
        : `<p>None have been added for ${next} yet.</p>`,
      button: { label: "Add holidays", url: webUrl("/settings/time-off") },
    });
  }
  return { emails: to.length };
}

// One company's jobs for one local date
async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await Company.findByPk(companyId);
    if (!company) return null;
    const out = { approvers: await remindApprovers(company, today), unused: await remindUnused(company, today) };
    if (moment(today, FMT).isoWeekday() === 1) out.digest = await weeklyDigest(company, today);
    if (today.slice(5) === "11-01") out.holidays = await remindHolidays(company, today);
    return out;
  });
}

// Hourly: runs the jobs of every company where it has just turned 8am
async function dailyRun(now = new Date()) {
  const companies = await sequelize.query("SELECT * FROM staflow_job_companies()", { type: sequelize.QueryTypes.SELECT });
  for (const c of companies) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: c.timezone, hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(now)
        .map((p) => [p.type, p.value]),
    );
    if (Number(parts.hour) !== HOUR) continue;
    await runDaily(c.id, `${parts.year}-${parts.month}-${parts.day}`).catch((e) =>
      console.error(`Time off jobs failed for company ${c.id}`, e),
    );
  }
}

module.exports = { remindApprovers, weeklyDigest, remindUnused, remindHolidays, runDaily, dailyRun };

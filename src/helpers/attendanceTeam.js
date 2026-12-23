const { Op } = require("sequelize");
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const a = require("./attendance");
const { managerOf, reportsOf } = require("./orgChart");
const { asPage } = require("./peoplePage");
const { withDescendants } = require("./departments");
const { holidaysBetween } = require("./timeOff");

const { AttendanceEntry, AttendanceCorrection, TimeOffRequest, DepartmentMember, EmployeeProfile, User } = models;

// 👉 Everyone's attendance: each person's status each day, the Today
// board, the register, corrections and closing forgotten clock-outs.
//
// Who sees whom: attendance.manage sees everyone; a manager sees the
// people who report to them (helpers/orgChart.js), as with time off.
//
// A day's status, first match wins:
// - clocked in that day: late, left_early or present (late beats left early;
//   both are flagged)
// - on_leave: approved time off that day
// - holiday: a public holiday
// - weekend: not one of the company's working days
// - not_started: before they started (their start date, else when their
//   account was made), or before the company's first clock-in: days
//   before it used attendance aren't absences
// - upcoming: a day still to come
// - not_in: today, a working day, no clock-in yet, before the work day ends
// - absent: a working day gone by (today too, once work hours are over)
//   with none of the above

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Corrections can go this far back
const CORRECT_DAYS_BACK = 60;
// The register shows at most this many days
const MAX_REGISTER_DAYS = 31;

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const datesBetween = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
const nameOf = (u) => (u ? u.fullName() : "Someone");
const longDay = (d) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const longDate = (d) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${d}T00:00:00Z`),
  );
const timeText = (instant, company) => {
  if (!instant) return "";
  const m = a.local(instant, company).minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

// 👉 Who the viewer sees

const seesEveryone = (ctx) => ctx.can("attendance.manage");

/** The ids the viewer sees, or null for everyone. Refuses those who see nobody. */
async function visibleIds(ctx) {
  if (seesEveryone(ctx)) return null;
  const ids = (await reportsOf(ctx.user.id)).map(Number);
  if (!ids.length) throw new RequestError([{ field: "permission", message: "You don't have permission to see other people's attendance" }]);
  return ids;
}

async function canSee(ctx, userId) {
  if (Number(userId) === Number(ctx.user.id) || seesEveryone(ctx)) return true;
  return (await managerOf(userId)) === Number(ctx.user.id);
}

// The active people the viewer sees, in a department (and those below it) if given
async function peopleFor(ctx, departmentId = null) {
  let ids = await visibleIds(ctx);
  if (departmentId) {
    const departments = await withDescendants(departmentId);
    const members = (await DepartmentMember.findAll({ where: { department_id: departments }, attributes: ["user_id"] })).map((m) => Number(m.user_id));
    ids = ids ? ids.filter((id) => members.includes(id)) : [...new Set(members)];
  }
  if (ids && !ids.length) return [];
  const people = await User.findAll({
    // Staff added without a sign-in can't clock in, so aren't tracked
    where: { status: "active", signs_in: true, ...(ids ? { id: ids } : {}) },
    include: [{ association: "profile" }],
    order: [["first_name", "ASC"], ["last_name", "ASC"]],
  });
  return asPage(people);
}

// 👉 Statuses

// When each person started: their start date, else the day their account was made
async function startDates(users, company) {
  const profiles = await EmployeeProfile.findAll({ where: { user_id: users.map((u) => u.id) }, attributes: ["user_id", "start_date"] });
  const byUser = new Map(profiles.map((p) => [Number(p.user_id), p.start_date]));
  return new Map(users.map((u) => [Number(u.id), byUser.get(Number(u.id)) || a.local(u.createdAt, company).date]));
}

// Approved leave: Map(user_id → Map(date → type name))
async function leaveBetween(userIds, from, to) {
  const requests = await TimeOffRequest.findAll({
    where: { status: "approved", user_id: userIds, start_date: { [Op.lte]: to }, end_date: { [Op.gte]: from } },
    include: [{ association: "type" }],
  });
  const out = new Map();
  for (const r of requests) {
    const uid = Number(r.user_id);
    if (!out.has(uid)) out.set(uid, new Map());
    for (const d of datesBetween(r.start_date > from ? r.start_date : from, r.end_date < to ? r.end_date : to)) {
      out.get(uid).set(d, r.type?.name ?? "Leave");
    }
  }
  return out;
}

/**
 * Every person's cell for every date between from and to:
 * Map(user_id → [cell]) where a cell is a day (helpers/attendance.js
 * summarise) or an empty one, plus status, leave_type and holiday.
 */
async function cells(users, company, { from, to }, now = new Date()) {
  if (!users.length) return { dates: datesBetween(from, to), holidays: new Map(), byUser: new Map() };
  const ids = users.map((u) => Number(u.id));
  const r = await a.rules();
  const [entries, leave, holidayList, started, firstClock] = await Promise.all([
    AttendanceEntry.findAll({ where: { user_id: ids, date: { [Op.between]: [from, to] } }, order: [["clock_in_at", "ASC"]] }),
    leaveBetween(ids, from, to),
    holidaysBetween(from, to),
    startDates(users, company),
    AttendanceEntry.min("date"),
  ]);
  const holidays = new Map();
  for (const h of holidayList) if (!holidays.has(h.date)) holidays.set(h.date, h.name);
  const grouped = a.group(entries);
  const today = a.todayIn(company, now);
  // Attendance counts from the company's first clock-in (today if none yet)
  const tracking = firstClock ?? today;
  // After today's work hours, nobody's coming: not in yet becomes absent
  const dayOver = a.local(now, company).minutes >= a.minutesOf(r.config.end_time);
  const dates = datesBetween(from, to);

  const byUser = new Map();
  for (const uid of ids) {
    const row = dates.map((date) => {
      const list = grouped.get(uid)?.get(date);
      const workday = r.working.includes(a.weekdayOf(date));
      const base = list
        ? a.summarise(date, list, company, r, now)
        : { date, entries: [], first_in: null, last_out: null, open: false, minutes: 0, workday, late: false, left_early: false, away: false, auto_closed: false };
      const leaveType = leave.get(uid)?.get(date) ?? null;
      const holiday = holidays.get(date) ?? null;
      let status;
      if (list) status = base.late ? "late" : base.left_early ? "left_early" : "present";
      else if (leaveType) status = "on_leave";
      else if (holiday) status = "holiday";
      else if (!workday) status = "weekend";
      else if (date < started.get(uid) || date < tracking) status = "not_started";
      else if (date > today) status = "upcoming";
      else if (date === today && !dayOver) status = "not_in";
      else status = "absent";
      return { ...base, user_id: uid, status, leave_type: leaveType, holiday };
    });
    byUser.set(uid, row);
  }
  return { dates, holidays, byUser };
}

// 👉 The Today board


async function todayBoard(ctx, { departmentId = null } = {}, now = new Date()) {
  const company = ctx.company;
  const today = a.todayIn(company, now);
  const users = await peopleFor(ctx, departmentId);
  const { byUser, holidays } = await cells(users, company, { from: today, to: today }, now);
  const people = users.map((user) => ({ user, ...byUser.get(Number(user.id))[0] }));
  const count = (fn) => people.filter(fn).length;
  return {
    date: today,
    holiday: holidays.get(today) ?? null,
    people,
    counts: {
      people: people.length,
      in: count((p) => p.open),
      clocked: count((p) => p.entries.length > 0),
      late: count((p) => p.late),
      // Not in yet, or absent once the work day is over
      not_in: count((p) => p.status === "not_in" || p.status === "absent"),
      on_leave: count((p) => p.status === "on_leave"),
      away: count((p) => p.away),
    },
  };
}

// 👉 The register

async function register(ctx, { from, to, departmentId = null }, now = new Date()) {
  if (!DATE.test(`${from}`) || !DATE.test(`${to}`) || from > to) throw new RequestError([{ field: "from", message: "Choose a date range" }]);
  if (datesBetween(from, to).length > MAX_REGISTER_DAYS) throw new RequestError([{ field: "from", message: `Choose ${MAX_REGISTER_DAYS} days or fewer` }]);
  const users = await peopleFor(ctx, departmentId);
  const { dates, holidays, byUser } = await cells(users, ctx.company, { from, to }, now);
  const r = await a.rules();
  return {
    days: dates.map((date) => ({ date, workday: r.working.includes(a.weekdayOf(date)), holiday: holidays.get(date) ?? null })),
    people: users.map((user) => {
      const row = byUser.get(Number(user.id));
      const n = (s) => row.filter((c) => c.status === s).length;
      return {
        user,
        cells: row,
        totals: {
          present: row.filter((c) => c.entries.length > 0).length,
          late: row.filter((c) => c.late).length,
          left_early: row.filter((c) => c.left_early).length,
          absent: n("absent"),
          on_leave: n("on_leave"),
          minutes: row.reduce((s, c) => s + c.minutes, 0),
        },
      };
    }),
  };
}

// One person's day, for someone allowed to see it
async function dayFor(ctx, userId, date, now = new Date()) {
  if (!(await canSee(ctx, userId))) throw new RequestError([{ field: "user_id", message: "You don't have permission to see their attendance" }]);
  if (!DATE.test(`${date}`)) throw new RequestError([{ field: "date", message: "Choose a day" }]);
  const user = await User.findByPk(userId);
  if (!user) throw new RequestError([{ field: "user_id", message: "That person no longer exists" }]);
  const { byUser } = await cells([user], ctx.company, { from: date, to: date }, now);
  return { user, ...byUser.get(Number(user.id))[0] };
}

// 👉 Corrections

/**
 * Checks a correction someone asks for. Times are HH:MM on the day, in the
 * company's time zone; no clock-out leaves it open (today only).
 */
async function checkCorrection(ctx, input, now = new Date()) {
  const company = ctx.company;
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const today = a.todayIn(company, now);
  const date = `${input.date ?? ""}`;
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) fail("date", "Choose a day");
  else if (date > today) fail("date", "Choose today or an earlier day");
  else if (date < addDays(today, -CORRECT_DAYS_BACK)) fail("date", `Corrections go back ${CORRECT_DAYS_BACK} days`);
  const inTime = `${input.clock_in ?? ""}`.trim();
  const outTime = blank(input.clock_out) ? null : `${input.clock_out}`.trim();
  if (!TIME.test(inTime)) fail("clock_in", "Use a time like 08:30");
  if (outTime && !TIME.test(outTime)) fail("clock_out", "Use a time like 17:00");
  if (TIME.test(inTime) && outTime && TIME.test(outTime) && a.minutesOf(outTime) <= a.minutesOf(inTime)) fail("clock_out", "Clocking out comes after clocking in");
  const reason = blank(input.reason) ? "" : `${input.reason}`.trim();
  if (!reason) fail("reason", "Say what happened");
  else if (reason.length > 500) fail("reason", "Use 500 characters or fewer");
  if (errors.length) throw new RequestError(errors);

  let entry = null;
  if (input.entry_id) {
    entry = await AttendanceEntry.findOne({ where: { id: input.entry_id, user_id: ctx.user.id } });
    if (!entry) fail("entry_id", "That clock-in no longer exists");
    else if (entry.date !== date) fail("entry_id", "That clock-in is on another day");
  }
  const clockIn = a.instantOf(date, inTime, company);
  const clockOut = outTime ? a.instantOf(date, outTime, company) : null;
  if (clockIn > now || (clockOut && clockOut > now)) fail(clockOut && clockOut > now ? "clock_out" : "clock_in", "That time hasn't happened yet");
  if (!clockOut && date !== today) fail("clock_out", "Add when you clocked out");
  if (!clockOut && !entry && (await a.openEntry(ctx.user.id))) fail("clock_out", "You're clocked in already; add when you clocked out");

  // It mustn't overlap their other times that day
  const others = await AttendanceEntry.findAll({ where: { user_id: ctx.user.id, date, ...(entry ? { id: { [Op.ne]: entry.id } } : {}) } });
  const end = clockOut ?? now;
  const overlaps = others.some((o) => clockIn < (o.clock_out_at ?? now) && o.clock_in_at < end);
  if (overlaps) fail("clock_in", "Those times overlap another clock-in that day");

  const waiting = await AttendanceCorrection.findOne({
    where: { user_id: ctx.user.id, status: "pending", ...(entry ? { entry_id: entry.id } : { date, entry_id: null }) },
  });
  if (waiting) fail("date", "You've already asked for a correction to this; cancel it to ask again");
  if (errors.length) throw new RequestError(errors);
  return { date, entry, clockIn, clockOut, reason };
}

async function requestCorrection(ctx, input, now = new Date()) {
  const { date, entry, clockIn, clockOut, reason } = await checkCorrection(ctx, input, now);
  const correction = await AttendanceCorrection.create({
    user_id: ctx.user.id,
    date,
    entry_id: entry?.id ?? null,
    clock_in_at: clockIn,
    clock_out_at: clockOut,
    reason,
    approver_id: await managerOf(ctx.user.id),
  });
  notify(notifyRequested, ctx.company, correction);
  return correction;
}

// Can decide it: whoever it was sent to, or anyone who sees everyone; never their own
const canDecide = (ctx, c) =>
  c.status === "pending" && Number(c.user_id) !== Number(ctx.user.id) && (seesEveryone(ctx) || Number(c.approver_id) === Number(ctx.user.id));

// Waiting for the viewer: sent to them, plus the HR queue (and with
// scope "all", every pending one) for those who see everyone
function waitingWhere(ctx, scope = "mine") {
  const notMine = { user_id: { [Op.ne]: ctx.user.id } };
  if (!seesEveryone(ctx)) return { status: "pending", approver_id: ctx.user.id, ...notMine };
  if (scope === "all") return { status: "pending", ...notMine };
  return { status: "pending", ...notMine, [Op.or]: [{ approver_id: ctx.user.id }, { approver_id: null }] };
}

const toDecide = (ctx, scope) =>
  AttendanceCorrection.findAll({ where: waitingWhere(ctx, scope), order: [["createdAt", "ASC"]] });
const toDecideCount = (ctx) => AttendanceCorrection.count({ where: waitingWhere(ctx) });

// Recently decided, for those who decide them
async function decided(ctx) {
  const where = { status: ["approved", "declined"], decided_at: { [Op.gte]: new Date(Date.now() - 30 * 86400000) } };
  if (!seesEveryone(ctx)) where.user_id = await visibleIds(ctx);
  return AttendanceCorrection.findAll({ where, order: [["decided_at", "DESC"]], limit: 50 });
}

const mine = (ctx) =>
  AttendanceCorrection.findAll({
    where: { user_id: ctx.user.id, createdAt: { [Op.gte]: new Date(Date.now() - 90 * 86400000) } },
    order: [["createdAt", "DESC"]],
  });

async function decide(ctx, id, approve, note, now = new Date()) {
  const c = await AttendanceCorrection.findByPk(id);
  if (!c || !(await canSee(ctx, c.user_id))) throw new RequestError([{ field: "id", message: "That correction no longer exists" }]);
  if (c.status !== "pending") throw new RequestError([{ field: "id", message: "That correction has already been decided" }]);
  if (!canDecide(ctx, c)) throw new RequestError([{ field: "id", message: "You can't decide this correction" }]);
  const decisionNote = blank(note) ? null : `${note}`.trim().slice(0, 500);
  if (!approve && !decisionNote) throw new RequestError([{ field: "note", message: "Say why, so they know" }]);

  if (approve) {
    const values = { clock_in_at: c.clock_in_at, clock_out_at: c.clock_out_at, auto_closed: false, corrected_by: ctx.user.id };
    const entry = c.entry_id ? await AttendanceEntry.findByPk(c.entry_id) : null;
    if (entry) await entry.update(values);
    else {
      if (!c.clock_out_at && (await a.openEntry(c.user_id))) {
        throw new RequestError([{ field: "id", message: "They're clocked in already, so this can't add another open clock-in" }]);
      }
      await AttendanceEntry.create({ user_id: c.user_id, date: c.date, ...values });
    }
  }
  await c.update({ status: approve ? "approved" : "declined", decided_by: ctx.user.id, decided_at: now, decision_note: decisionNote });
  notify(notifyDecided, ctx.company, c);
  return c;
}

async function cancel(ctx, id) {
  const c = await AttendanceCorrection.findOne({ where: { id, user_id: ctx.user.id } });
  if (!c) throw new RequestError([{ field: "id", message: "That correction no longer exists" }]);
  if (c.status !== "pending") throw new RequestError([{ field: "id", message: "That correction has already been decided" }]);
  return c.update({ status: "cancelled" });
}

// 👉 Closing forgotten clock-outs (the daily job)

/**
 * Closes every clock-in from before today that's still open, at the end
 * of work hours that day (or when they clocked in, if that was later), and
 * tells each person. Returns how many it closed.
 */
async function closeForgotten(company, today) {
  const { config } = await a.rules();
  const open = await AttendanceEntry.findAll({ where: { clock_out_at: null, date: { [Op.lt]: today } }, order: [["clock_in_at", "ASC"]] });
  const byUser = new Map();
  for (const e of open) {
    const end = a.instantOf(e.date, config.end_time, company);
    await e.update({ clock_out_at: end > e.clock_in_at ? end : e.clock_in_at, auto_closed: true });
    if (!byUser.has(e.user_id)) byUser.set(e.user_id, []);
    byUser.get(e.user_id).push(e);
  }
  for (const [userId, entries] of byUser) {
    const user = await User.findByPk(userId);
    if (!user || user.status !== "active") continue;
    const email = require("./email");
    const lines = entries.map((e) => `<li>${longDate(e.date)}: in at ${timeText(e.clock_in_at, company)}, closed at ${timeText(e.clock_out_at, company)}</li>`);
    await email
      .sendEmail(company, user.email, "attendanceAutoClosed", {
        first_name: user.first_name,
        days_html: `<ul>${lines.join("")}</ul>`,
        button: { label: "Ask for a correction", url: email.webUrl("/attendance") },
      })
      .catch((err) => console.error("Attendance email failed (closeForgotten)", err.message));
  }
  return open.length;
}

// 👉 The morning email (the daily job, after closeForgotten)

// The working day before today that wasn't a public holiday, within a week
async function lastWorkingDay(today) {
  const { working } = await a.rules();
  const holidays = new Set((await holidaysBetween(addDays(today, -7), addDays(today, -1))).map((h) => h.date));
  for (let i = 1; i <= 7; i += 1) {
    const d = addDays(today, -i);
    if (working.includes(a.weekdayOf(d)) && !holidays.has(d)) return d;
  }
  return null;
}

// What's worth telling about a person's day, as a line of HTML, or null
function issueLine(cell, user, company) {
  const email = require("./email");
  const bits = [];
  if (cell.status === "absent") bits.push("absent");
  if (cell.late) bits.push(`late, in at ${timeText(cell.first_in, company)}`);
  if (cell.left_early) bits.push(`left early, out at ${timeText(cell.last_out, company)}`);
  if (cell.auto_closed) bits.push("didn't clock out");
  if (cell.away) bits.push("clocked in or out away from the offices");
  return bits.length ? `<li><strong>${email.escapeHtml(user.fullName())}</strong>: ${bits.join("; ")}</li>` : null;
}

/**
 * Each working morning: tells HR (attendance.manage) about everyone, and
 * each other manager about their people, on the last working day: who was
 * absent, late, left early, didn't clock out or was away, and corrections
 * waiting for them. Nobody gets an empty email. Returns what it sent.
 */
async function morningDigest(company, today) {
  const { config, working } = await a.rules();
  if (!config.manager_digest) return { day: null, emails: 0 };
  const isHoliday = (await holidaysBetween(today, today)).length > 0;
  if (!working.includes(a.weekdayOf(today)) || isHoliday) return { day: null, emails: 0 };
  const day = await lastWorkingDay(today);
  if (!day) return { day: null, emails: 0 };

  const users = await User.findAll({ where: { status: "active", signs_in: true }, order: [["first_name", "ASC"], ["last_name", "ASC"]] });
  const { byUser } = await cells(users, company, { from: day, to: day }, new Date(`${today}T00:00:00Z`));
  const lines = new Map();
  for (const u of users) {
    const line = issueLine(byUser.get(Number(u.id))[0], u, company);
    if (line) lines.set(Number(u.id), line);
  }
  const pending = await AttendanceCorrection.findAll({ where: { status: "pending" }, attributes: ["approver_id", "user_id"] });

  const hr = await hrPeople();
  const hrIds = new Set(hr.map((u) => Number(u.id)));
  const managerOfUser = new Map(await Promise.all(users.map(async (u) => [Number(u.id), await managerOf(u.id)])));
  const managers = users.filter((m) => !hrIds.has(Number(m.id)) && [...managerOfUser.values()].includes(Number(m.id)));

  const email = require("./email");
  let sent = 0;
  const send = async (to, people, waiting) => {
    const mine = people.filter((id) => id !== Number(to.id) && lines.has(id)).map((id) => lines.get(id));
    if (!mine.length && !waiting) return;
    await email.sendEmail(company, to.email, "attendanceDigest", {
      recipient: to.first_name,
      day: longDay(day),
      day_short: longDate(day).replace(/,? \d{4}$/, ""),
      headline: mine.length ? `${mine.length} ${mine.length === 1 ? "person" : "people"} to look at` : "corrections waiting",
      people_html: mine.length ? `<ul>${mine.join("")}</ul>` : "<p>Everyone was in on time.</p>",
      waiting_html: waiting ? `<p>${waiting} ${waiting === 1 ? "correction is" : "corrections are"} waiting for you to decide.</p>` : "",
      button: { label: waiting ? "Review corrections" : "Open the register", url: email.webUrl(waiting ? "/attendance/corrections" : "/attendance/register") },
    });
    sent += 1;
  };
  for (const u of hr) {
    const waiting = pending.filter((c) => Number(c.user_id) !== Number(u.id) && (!c.approver_id || Number(c.approver_id) === Number(u.id))).length;
    await send(u, users.map((x) => Number(x.id)), waiting);
  }
  for (const m of managers) {
    const team = users.filter((x) => managerOfUser.get(Number(x.id)) === Number(m.id)).map((x) => Number(x.id));
    await send(m, team, pending.filter((c) => Number(c.approver_id) === Number(m.id)).length);
  }
  return { day, emails: sent };
}

// 👉 Emails

// Sends in the background, so a failed email never fails the request
function notify(fn, ...args) {
  Promise.resolve()
    .then(() => fn(...args))
    .catch((e) => console.error(`Attendance email failed (${fn.name})`, e.message));
}

const correctionText = (c, company) =>
  `${longDate(c.date)}, ${timeText(c.clock_in_at, company)} to ${c.clock_out_at ? timeText(c.clock_out_at, company) : "still in"}`;

// Everyone who sees everyone's attendance, with their accounts on: the HR queue
async function hrPeople() {
  const users = await User.findAll({ where: { status: "active" } });
  const out = [];
  for (const u of users) if ((await u.permissions()).includes("attendance.manage")) out.push(u);
  return out;
}

async function notifyRequested(company, c) {
  const email = require("./email");
  const employee = await User.findByPk(c.user_id);
  const to = c.approver_id ? [await User.findByPk(c.approver_id)].filter((u) => u?.status === "active") : await hrPeople();
  const others = to.filter((u) => Number(u.id) !== Number(c.user_id));
  await require("./push").push(others.map((u) => u.id), "approvals", {
    title: "Attendance to approve",
    body: `${nameOf(employee)} asked for a correction: ${longDate(c.date)}`,
    url: "/attendance/corrections",
  });
  for (const u of others) {
    await email.sendEmail(company, u.email, "attendanceCorrectionRequested", {
      recipient: u.first_name,
      employee: nameOf(employee),
      when: correctionText(c, company),
      kind: c.entry_id ? "change a clock-in" : "add a clock-in they missed",
      reason_html: `<p><em>“${email.escapeHtml(c.reason)}”</em></p>`,
      button: { label: "Review it", url: email.webUrl("/attendance/corrections") },
    });
  }
}

async function notifyDecided(company, c) {
  const email = require("./email");
  const [employee, decider] = await Promise.all([User.findByPk(c.user_id), User.findByPk(c.decided_by)]);
  if (!employee) return;
  await email.sendEmail(company, employee.email, "attendanceCorrectionDecided", {
    first_name: employee.first_name,
    outcome: c.status,
    decider: nameOf(decider),
    when: correctionText(c, company),
    note_html: c.decision_note ? `<p><em>“${email.escapeHtml(c.decision_note)}”</em></p>` : "",
    button: { label: "See your attendance", url: email.webUrl("/attendance") },
  });
}

module.exports = {
  seesEveryone,
  canSee,
  peopleFor,
  cells,
  todayBoard,
  register,
  dayFor,
  requestCorrection,
  canDecide,
  toDecide,
  toDecideCount,
  decided,
  mine,
  decide,
  cancel,
  closeForgotten,
  lastWorkingDay,
  morningDigest,
};

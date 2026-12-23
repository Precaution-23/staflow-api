const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const { managerOf } = require("./orgChart");

const { TimeOffSetting, TimeOffType, PublicHoliday, TimeOffRequest, TimeOffAdjustment, EmployeeProfile, User, File } =
  models;

// Time off, ported from yep-api's helpers/timeOff.js and timeOffBalance.js.
//
// Who decides a request: the person's manager (helpers/orgChart.js). With no
// manager it goes to the HR queue (approver_id null): everyone with
// timeoff.approve_all. With two steps switched on, a manager's approval
// moves it to the HR queue to be confirmed. Anyone with approve_all can
// decide any request, and their approval is final.

const FMT = "YYYY-MM-DD";
// Requests that hold their dates: a new request can't overlap these
const ACTIVE = ["pending", "approved"];

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const text = (v) => (blank(v) ? null : `${v}`.trim());
const day = (v) => moment(`${v ?? ""}`, FMT, true);
const isDate = (v) => day(v).isValid();
const round1 = (n) => Math.round(n * 10) / 10;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const formatDays = (n) => `${Number.isInteger(n) ? n : Number(n).toFixed(1)} ${Number(n) === 1 ? "day" : "days"}`;
const longDate = (d) => moment(d, FMT).format("ddd D MMM YYYY");

// Today's date where the company is
const todayIn = (company) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: company?.timezone || "Africa/Accra" }).format(new Date());

// Can see everyone's requests and balances
const seesAll = (ctx) => ctx.can("timeoff.approve_all") || ctx.can("timeoff.manage");

const settings = (options) => TimeOffSetting.current(options);

// 👉 Leave types (Settings › Time off)

const TYPE_FIELDS = [
  "name", "description", "color", "day_count", "days_per_year", "requires_approval", "document_after_days",
  "min_notice_days", "max_days_per_request", "allow_backdate", "allow_half_day", "remind_unused", "active",
];

/**
 * Checks a new or changed leave type: only the fields sent (all needed ones
 * on create). Returns { values, errors }.
 */
async function checkType(input, { type = null } = {}) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  for (const f of TYPE_FIELDS) {
    if (input[f] !== undefined) values[f] = typeof input[f] === "string" ? input[f].trim() : input[f];
  }

  if (!type || values.name !== undefined) {
    if (blank(values.name)) fail("name", "Name is required");
    else if (values.name.length > 60) fail("name", "Use 60 characters or fewer");
    else {
      const clash = await TimeOffType.findOne({
        where: { name: { [Op.iLike]: values.name.replace(/[\\%_]/g, (c) => `\\${c}`) }, ...(type ? { id: { [Op.ne]: type.id } } : {}) },
      });
      if (clash) fail("name", `There's already a ${clash.name} type`);
    }
  }
  if (values.description !== undefined) {
    values.description = text(values.description);
    if (values.description && values.description.length > 500) fail("description", "Use 500 characters or fewer");
  }
  if (values.color !== undefined) {
    if (!/^#[0-9a-fA-F]{6}$/.test(values.color ?? "")) fail("color", "Choose a colour");
    else values.color = values.color.toUpperCase();
  }
  if (values.day_count !== undefined && !TimeOffType.DAY_COUNTS.includes(values.day_count)) {
    fail("day_count", "Count working days or calendar days");
  }
  const halfDays = (f, label, { zero = true } = {}) => {
    if (values[f] === undefined || values[f] === null) return;
    const v = Number(values[f]);
    if (!Number.isFinite(v) || v < 0 || (!zero && v === 0) || (v * 2) % 1 !== 0 || v > 999) {
      fail(f, `${label}: use ${zero ? "0 or more" : "more than 0"}, in whole or half days`);
    } else values[f] = v;
  };
  halfDays("days_per_year", "Days per year");
  halfDays("document_after_days", "Document after");
  halfDays("max_days_per_request", "Longest request", { zero: false });
  if (values.min_notice_days !== undefined) {
    const v = values.min_notice_days ?? 0;
    if (!Number.isInteger(v) || v < 0 || v > 365) fail("min_notice_days", "Use 0 to 365 days");
    else values.min_notice_days = v;
  }
  for (const f of ["requires_approval", "allow_backdate", "allow_half_day", "remind_unused", "active"]) {
    if (values[f] !== undefined) values[f] = !!values[f];
  }
  return { values, errors };
}

// 👉 Public holidays
//
// A one-off holiday is on its date only. A repeating one is on its month and
// day every year from its date's year, so it's added once.

const isLeap = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const occurrence = (h, date) => ({ id: h.id, date, name: h.name, recurring: h.recurring, starts_on: h.date });

// Every holiday between two dates (inclusive), by date
async function holidaysBetween(start, end, options = {}) {
  const [oneOff, repeating] = await Promise.all([
    PublicHoliday.findAll({ where: { recurring: false, date: { [Op.between]: [start, end] } }, ...options }),
    PublicHoliday.findAll({ where: { recurring: true, date: { [Op.lte]: end } }, ...options }),
  ]);
  const out = oneOff.map((h) => occurrence(h, h.date));
  const first = Number(start.slice(0, 4));
  const last = Number(end.slice(0, 4));
  for (const h of repeating) {
    const mmdd = h.date.slice(5);
    for (let y = Math.max(first, Number(h.date.slice(0, 4))); y <= last; y += 1) {
      if (mmdd === "02-29" && !isLeap(y)) continue;
      const date = `${y}-${mmdd}`;
      if (date >= start && date <= end) out.push(occurrence(h, date));
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

/**
 * Checks a new or changed holiday. A repeating holiday keeps the year it
 * started when it's edited from a later year, so earlier years keep it.
 */
async function checkHoliday(input, { holiday = null } = {}) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const values = {};
  if (!holiday || input.name !== undefined) {
    values.name = `${input.name ?? ""}`.trim();
    if (!values.name) fail("name", "Name is required");
    else if (values.name.length > 100) fail("name", "Use 100 characters or fewer");
  }
  const recurring = input.recurring != null ? !!input.recurring : holiday ? holiday.recurring : true;
  if (!holiday || input.recurring != null) values.recurring = recurring;

  let date = holiday ? holiday.date : null;
  if (!holiday || input.date !== undefined) {
    if (!isDate(input.date)) {
      fail("date", "Choose a date");
      return { values, errors };
    }
    date = input.date;
  }
  if (holiday && holiday.recurring && recurring && date !== holiday.date) {
    const year = Math.min(Number(holiday.date.slice(0, 4)), Number(date.slice(0, 4)));
    date = `${year}-${date.slice(5)}`;
  }
  if (!holiday || date !== holiday.date) values.date = date;

  // Two holidays can't land on the same day in any year
  const year = Number(date.slice(0, 4));
  const mmdd = date.slice(5);
  const others = await PublicHoliday.findAll({ where: holiday ? { id: { [Op.ne]: holiday.id } } : {} });
  const clash = others.find((o) => {
    if (o.date.slice(5) !== mmdd) return false;
    const oYear = Number(o.date.slice(0, 4));
    if (recurring && o.recurring) return true;
    if (recurring) return oYear >= year;
    if (o.recurring) return oYear <= year;
    return o.date === date;
  });
  if (clash) {
    fail(
      "date",
      clash.recurring
        ? `${moment(date, FMT).format("D MMMM")} is already ${clash.name}, every year from ${clash.date.slice(0, 4)}`
        : `${longDate(clash.date)} is already ${clash.name}`,
    );
  }
  return { values, errors };
}

// 👉 Counting days

/**
 * How many days a request uses. Working-day types skip days outside the
 * working week and public holidays; calendar-day types count every day. A
 * half day takes off 0.5 (on a one-day request, either half makes it 0.5).
 * Returns { days, holidays: [{ date, name }], non_working_days }.
 */
async function countDays(type, startDate, endDate, startHalf = false, endHalf = false) {
  const start = day(startDate);
  const end = day(endDate);
  const out = { days: 0, holidays: [], non_working_days: 0 };
  if (!start.isValid() || !end.isValid() || end.isBefore(start)) return out;

  let workingDays = null;
  let holidays = null;
  if (type.day_count === "working") {
    const [s, list] = await Promise.all([settings(), holidaysBetween(start.format(FMT), end.format(FMT))]);
    workingDays = s.working_days.map(Number);
    holidays = new Map(list.map((h) => [h.date, h.name]));
  }

  const sameDay = start.isSame(end, "day");
  for (const d = start.clone(); !d.isAfter(end, "day"); d.add(1, "day")) {
    if (workingDays) {
      const key = d.format(FMT);
      if (!workingDays.includes(d.isoWeekday())) {
        out.non_working_days += 1;
        continue;
      }
      if (holidays.has(key)) {
        out.holidays.push({ date: key, name: holidays.get(key) });
        continue;
      }
    }
    let value = 1;
    if (sameDay) {
      if (startHalf || endHalf) value = 0.5;
    } else if ((d.isSame(start, "day") && startHalf) || (d.isSame(end, "day") && endHalf)) {
      value = 0.5;
    }
    out.days += value;
  }
  return out;
}

// 👉 Balances
//
// The leave year is a company setting:
// - anniversary: from each person's start date to the day before its next
//   anniversary, with the full allowance from day one. No start date, no
//   balance (nothing is blocked).
// - calendar: 1 January to 31 December. Someone who starts during the year
//   gets the part of the allowance for the rest of it, to the nearest half
//   day. No start date: the full allowance.
// Nothing carries over; HR adds or removes days for a leave year, as many
// times as they need, each with a reason. A request counts in the leave year
// its start date falls in. Types with no yearly allowance only count what
// was taken. Worked out from the rows every time, so it never drifts.

function leaveYear(mode, startDate, onDate) {
  if (mode === "calendar") {
    const y = onDate.slice(0, 4);
    return { start: `${y}-01-01`, end: `${y}-12-31` };
  }
  if (!startDate) return null;
  const joined = moment(startDate, FMT);
  const on = moment(onDate, FMT);
  let n = Math.max(0, on.diff(joined, "years"));
  // diff counts whole years; a 29 Feb start date can leave it one short
  while (joined.clone().add(n + 1, "years").isSameOrBefore(on, "day")) n += 1;
  return {
    start: joined.clone().add(n, "years").format(FMT),
    end: joined.clone().add(n + 1, "years").subtract(1, "day").format(FMT),
  };
}

// A type's allowance in a leave year: the part left after a mid-year start
// in calendar years. { allowance, part } where part says it was cut.
function allowanceFor(type, year, mode, startDate) {
  const full = type.days_per_year;
  if (full === null || full === undefined) return { allowance: null, part: false };
  if (mode !== "calendar" || !startDate || startDate <= year.start) return { allowance: full, part: false };
  if (startDate > year.end) return { allowance: 0, part: true };
  const inYear = moment(year.end, FMT).diff(moment(year.start, FMT), "days") + 1;
  const left = moment(year.end, FMT).diff(moment(startDate, FMT), "days") + 1;
  return { allowance: Math.round(((full * left) / inYear) * 2) / 2, part: true };
}

const sum = (rows) => round1(rows.reduce((n, r) => n + Number(r.days), 0));

function balanceOf(type, year, mode, startDate, requests, adjustments) {
  const mine = (r) => Number(r.type_id) === Number(type.id);
  const used = sum(requests.filter((r) => mine(r) && r.status === "approved"));
  const pending = sum(requests.filter((r) => mine(r) && r.status === "pending"));
  const extra = sum(adjustments.filter(mine));
  const { allowance, part } = allowanceFor(type, year, mode, startDate);
  const left = allowance === null ? null : round1(allowance + extra - used);
  return {
    type,
    year_start: year.start,
    year_end: year.end,
    allowance,
    part_year: part,
    extra,
    used,
    pending,
    left,
    // What a new request can still use: pending requests hold their days
    available: left === null ? null : round1(left - pending),
  };
}

async function startDateOf(userId) {
  const profile = await EmployeeProfile.findOne({ where: { user_id: userId }, attributes: ["start_date"] });
  return profile?.start_date ?? null;
}

async function yearRows(userId, year, { typeId = null, excludeId = null } = {}) {
  const byType = typeId ? { type_id: typeId } : {};
  return Promise.all([
    TimeOffRequest.findAll({
      attributes: ["id", "type_id", "status", "days"],
      where: {
        user_id: userId,
        ...byType,
        status: ACTIVE,
        start_date: { [Op.between]: [year.start, year.end] },
        ...(excludeId ? { id: { [Op.ne]: excludeId } } : {}),
      },
    }),
    TimeOffAdjustment.findAll({ where: { user_id: userId, ...byType, year_start: year.start } }),
  ]);
}

/**
 * One type's balance in the leave year holding `on`. Null when there's no
 * leave year (anniversary years without a start date).
 */
async function balanceFor(userId, type, on, { excludeId = null } = {}) {
  const [s, startDate] = await Promise.all([settings(), startDateOf(userId)]);
  const year = leaveYear(s.leave_year, startDate, on);
  if (!year) return null;
  const [requests, adjustments] = await yearRows(userId, year, { typeId: type.id, excludeId });
  return balanceOf(type, year, s.leave_year, startDate, requests, adjustments);
}

/**
 * Every active type's balance in the leave year holding `on`:
 * { user_id, leave_year, start_date, year_start, year_end, balances }.
 * With no leave year, balances is empty.
 */
async function balancesFor(userId, on) {
  const [s, startDate] = await Promise.all([settings(), startDateOf(userId)]);
  const year = leaveYear(s.leave_year, startDate, on);
  const summary = {
    user_id: userId,
    leave_year: s.leave_year,
    start_date: startDate,
    year_start: year?.start ?? null,
    year_end: year?.end ?? null,
  };
  if (!year) return { ...summary, balances: [] };
  const [types, [requests, adjustments]] = await Promise.all([
    TimeOffType.findAll({ where: { active: true }, order: [["position", "ASC"], ["name", "ASC"]] }),
    yearRows(userId, year),
  ]);
  return { ...summary, balances: types.map((t) => balanceOf(t, year, s.leave_year, startDate, requests, adjustments)) };
}

// 👉 Checking a request

/**
 * Checks a new request. `type` is the TimeOffType, `userId` whose time off
 * it is. `recording` (HR filing for someone else) skips the notice,
 * backdating and balance rules, e.g. sick days recorded afterwards.
 * Returns { errors, count }.
 */
async function checkRequest(input, { type, userId, recording, today, hasDocument }) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  if (!type) fail("type_id", "Choose a type of leave");
  else if (!type.active) fail("type_id", `${type.name} leave is no longer offered`);
  if (!isDate(input.start_date)) fail("start_date", "Choose a start date");
  if (!isDate(input.end_date)) fail("end_date", "Choose an end date");
  if (errors.length) return { errors, count: null };

  const start = day(input.start_date);
  const end = day(input.end_date);
  if (end.isBefore(start)) fail("end_date", "The end date can't be before the start date");
  else if (end.diff(start, "days") > 366) fail("end_date", "A request can't be longer than a year");
  if (errors.length) return { errors, count: null };

  const startHalf = !!input.start_half_day;
  const endHalf = !!input.end_half_day;
  if ((startHalf || endHalf) && !type.allow_half_day) fail("start_half_day", `${type.name} leave can't be taken in half days`);
  if (!blank(input.reason) && `${input.reason}`.trim().length > 1000) fail("reason", "Use 1,000 characters or fewer");

  if (!recording) {
    if (start.isBefore(today, "day") && !type.allow_backdate) {
      fail("start_date", `${type.name} leave can't start in the past`);
    } else if (type.min_notice_days > 0) {
      const earliest = day(today).add(type.min_notice_days, "days");
      if (start.isBefore(earliest, "day")) {
        fail(
          "start_date",
          `${type.name} leave needs ${plural(type.min_notice_days, "day")}' notice: the earliest start is ${longDate(earliest.format(FMT))}`,
        );
      }
    }
  }

  const count = await countDays(type, start.format(FMT), end.format(FMT), startHalf, endHalf);
  if (count.days <= 0) fail("end_date", "Those dates are all days off or public holidays, so there's nothing to take");
  if (type.max_days_per_request !== null && count.days > type.max_days_per_request) {
    fail("end_date", `${type.name} leave is at most ${formatDays(type.max_days_per_request)} per request`);
  }
  if (type.document_after_days !== null && count.days > type.document_after_days && !hasDocument) {
    fail(
      "document_file_id",
      type.document_after_days === 0
        ? `${type.name} leave needs a supporting document`
        : `${type.name} leave over ${formatDays(type.document_after_days)} needs a supporting document`,
    );
  }

  // Not more than is left that leave year. HR recording can go over (e.g.
  // leave agreed in advance), which makes the balance negative.
  if (!recording && type.days_per_year !== null && count.days > 0) {
    const balance = await balanceFor(userId, type, start.format(FMT));
    if (balance && count.days > balance.available) {
      const yearEnd = longDate(balance.year_end);
      const held = balance.pending ? ` (${formatDays(balance.pending)} already waiting for approval)` : "";
      fail(
        "end_date",
        balance.available <= 0
          ? `You have no ${type.name} leave left in your leave year to ${yearEnd}${held}`
          : `You have ${formatDays(balance.available)} of ${type.name} leave left in your leave year to ${yearEnd}${held}; this needs ${formatDays(count.days)}`,
      );
    }
  }

  const overlap = await TimeOffRequest.findOne({
    where: {
      user_id: userId,
      status: ACTIVE,
      start_date: { [Op.lte]: end.format(FMT) },
      end_date: { [Op.gte]: start.format(FMT) },
    },
  });
  if (overlap) {
    fail(
      "start_date",
      `This overlaps ${overlap.status === "approved" ? "approved" : "pending"} time off from ${longDate(overlap.start_date)} to ${longDate(overlap.end_date)}`,
    );
  }
  return { errors, count };
}

// A supporting document uploaded for the request (area time_off, ready,
// belonging to the person and not used by another request)
async function checkDocument(fileId, userId) {
  if (blank(fileId)) return { file: null, errors: [] };
  const file = await File.findByPk(fileId);
  const used = file && (await TimeOffRequest.count({ where: { document_file_id: file.id } }));
  if (!file || file.area !== "time_off" || file.status !== "ready" || Number(file.owner_id) !== Number(userId) || used) {
    return { file: null, errors: [{ field: "document_file_id", message: "Upload the document again" }] };
  }
  return { file, errors: [] };
}

// 👉 Who sees and decides what

// The person, whoever decides or decided it, their manager, and HR
async function canView(ctx, request) {
  const me = Number(ctx.user.id);
  if (seesAll(ctx)) return true;
  if ([request.user_id, request.approver_id, request.manager_approved_by, request.decided_by].map(Number).includes(me)) {
    return true;
  }
  return (await managerOf(request.user_id)) === me;
}

// Whoever it's waiting on, or anyone with approve_all. Never your own,
// except the owner, who has nobody above them.
function canDecide(ctx, request) {
  if (request.status !== "pending") return false;
  const me = Number(ctx.user.id);
  if (Number(request.user_id) === me && !ctx.isOwner) return false;
  return Number(request.approver_id) === me || ctx.can("timeoff.approve_all");
}

// Approved leave: the person before it starts; timeoff.manage any time
function canCancel(ctx, request, today) {
  if (request.status !== "approved") return false;
  if (ctx.can("timeoff.manage")) return true;
  return Number(request.user_id) === Number(ctx.user.id) && request.start_date > today;
}

// Pending, before a manager has approved it in two steps
const canReassign = (ctx, request) =>
  request.status === "pending" && !request.manager_approved_by && ctx.can("timeoff.approve_all");

async function findVisible(ctx, id) {
  const request = await TimeOffRequest.findByPk(id, { include: [{ association: "type" }] });
  if (!request || !(await canView(ctx, request))) throw new Error("Time off request not found");
  return request;
}

// Who decides a new request: their manager while their account is on;
// otherwise the HR queue (null)
async function firstApprover(userId) {
  const id = await managerOf(userId);
  if (!id) return null;
  const manager = await User.findByPk(id, { attributes: ["id", "status"] });
  return manager?.status === "active" ? manager.id : null;
}

// Pending requests someone can decide (a where clause). mine: sent to
// them, plus the HR queue with approve_all; all: every pending request.
function waitingFor(ctx, scope = "mine") {
  const me = Number(ctx.user.id);
  const notMine = ctx.isOwner ? {} : { user_id: { [Op.ne]: me } };
  if (!ctx.can("timeoff.approve_all")) return { status: "pending", approver_id: me, ...notMine };
  if (scope === "all") return { status: "pending", ...notMine };
  // Mine: sent to me, plus the HR queue
  return { status: "pending", ...notMine, [Op.or]: [{ approver_id: me }, { approver_id: null }] };
}

// Everyone with approve_all whose account is on: the HR queue
async function hrPeople() {
  const users = await User.findAll({ where: { status: "active" } });
  const out = [];
  for (const u of users) if ((await u.permissions()).includes("timeoff.approve_all")) out.push(u);
  return out;
}

// 👉 Emails

const nameOf = (u) => (u ? u.fullName() : "Someone");

function whenText(r) {
  if (r.start_date === r.end_date) {
    return `${longDate(r.start_date)}${r.start_half_day || r.end_half_day ? " (half day)" : ""}`;
  }
  return `${longDate(r.start_date)}${r.start_half_day ? " (from midday)" : ""} to ${longDate(r.end_date)}${r.end_half_day ? " (until midday)" : ""}`;
}

// Sends in the background, so a failed email never fails the request
function notify(fn, ...args) {
  Promise.resolve()
    .then(() => fn(...args))
    .catch((e) => console.error(`Time off email failed (${fn.name})`, e.message));
}

const email = () => require("./email");
const push = (...args) => require("./push").push(...args);
const people = (ids) => User.findAll({ where: { id: ids.filter(Boolean) } });
const byId = (users, id) => users.find((u) => Number(u.id) === Number(id)) ?? null;
const quote = (note) => (note ? `<p><em>“${email().escapeHtml(note)}”</em></p>` : "");

// Whoever decides it now: the approver, or everyone in the HR queue.
// [[user, greeting]]
async function deciders(request, skipId = null) {
  if (request.approver_id) {
    const approver = await User.findByPk(request.approver_id);
    return approver && approver.status === "active" && Number(approver.id) !== Number(skipId) ? [[approver, approver.first_name]] : [];
  }
  return (await hrPeople()).filter((u) => Number(u.id) !== Number(skipId)).map((u) => [u, u.first_name]);
}

const requestVars = (request, type, employee) => ({
  employee: nameOf(employee),
  type: type.name,
  when: whenText(request),
  days: formatDays(request.days),
});

// To whoever decides it now. After a manager's approval (two steps) it
// says who approved it.
async function notifyRequested(company, request) {
  const type = await request.getType();
  const [employee, manager] = await people([request.user_id, request.manager_approved_by]).then((us) => [
    byId(us, request.user_id),
    byId(us, request.manager_approved_by),
  ]);
  const vars = {
    ...requestVars(request, type, employee),
    reason_html: quote(request.reason),
    manager_html: manager
      ? `<p>${email().escapeHtml(nameOf(manager))} has approved it${request.manager_note ? ` and wrote: <em>“${email().escapeHtml(request.manager_note)}”</em>` : ""}. It needs HR to confirm.</p>`
      : "",
    button: { label: "Review the request", url: email().webUrl("/time-off/approvals") },
  };
  const to = await deciders(request, request.user_id);
  await push(to.map(([u]) => u.id), "approvals", {
    title: "Time off to approve",
    body: `${vars.employee} asked for time off: ${vars.when}`,
    url: "/time-off/approvals",
  });
  for (const [u, first] of to) {
    await email().sendEmail(company, u.email, "timeOffRequested", { ...vars, recipient: first });
  }
}

// To the employee once approved or declined
async function notifyDecided(company, request) {
  const type = await request.getType();
  const us = await people([request.user_id, request.decided_by]);
  const employee = byId(us, request.user_id);
  if (!employee || Number(employee.id) === Number(request.decided_by)) return;
  const outcome = request.status === "approved" ? "approved" : "declined";
  await push([employee.id], "time_off", { title: `Time off ${outcome}`, body: `Your time off was ${outcome}: ${whenText(request)}`, url: "/time-off" });
  await email().sendEmail(company, employee.email, "timeOffDecided", {
    ...requestVars(request, type, employee),
    first_name: employee.first_name,
    outcome,
    decider: nameOf(byId(us, request.decided_by)),
    note_html: quote(request.decision_note),
    button: { label: "See your time off", url: email().webUrl("/time-off") },
  });
}

// HR recorded approved time off for someone
async function notifyRecorded(company, request) {
  const type = await request.getType();
  const us = await people([request.user_id, request.created_by]);
  const employee = byId(us, request.user_id);
  if (!employee || employee.status !== "active") return;
  await push([employee.id], "time_off", { title: "Time off added", body: `HR added time off for you: ${whenText(request)}`, url: "/time-off" });
  await email().sendEmail(company, employee.email, "timeOffRecorded", {
    ...requestVars(request, type, employee),
    first_name: employee.first_name,
    recorder: nameOf(byId(us, request.created_by)),
    button: { label: "See your time off", url: email().webUrl("/time-off") },
  });
}

// The employee took back a pending request: tell whoever was to decide it
async function notifyWithdrawn(company, request) {
  const type = await request.getType();
  const employee = await User.findByPk(request.user_id);
  const vars = requestVars(request, type, employee);
  for (const [to, first] of await deciders(request, request.user_id)) {
    await email().sendEmail(company, to.email, "timeOffWithdrawn", { ...vars, recipient: first });
  }
}

// Approved leave was cancelled: tell whoever decided it (unless they did
// it), and the employee when someone else cancelled it
async function notifyCancelled(company, request) {
  const type = await request.getType();
  const us = await people([request.user_id, request.cancelled_by, request.decided_by]);
  const employee = byId(us, request.user_id);
  const canceller = byId(us, request.cancelled_by);
  const decider = byId(us, request.decided_by);
  const vars = { ...requestVars(request, type, employee), canceller: nameOf(canceller) };
  const own = Number(request.user_id) === Number(request.cancelled_by);
  vars.whose_html = own ? "their own" : `<strong>${email().escapeHtml(vars.employee)}</strong>'s`;
  if (decider && decider.status === "active" && Number(decider.id) !== Number(request.cancelled_by) && Number(decider.id) !== Number(request.user_id)) {
    await email().sendEmail(company, decider.email, "timeOffCancelled", { ...vars, recipient: decider.first_name });
  }
  if (employee && !own && employee.status === "active") {
    await push([employee.id], "time_off", { title: "Time off cancelled", body: `Your time off was cancelled: ${whenText(request)}`, url: "/time-off" });
    await email().sendEmail(company, employee.email, "timeOffCancelledForEmployee", {
      ...vars,
      first_name: employee.first_name,
      button: { label: "See your time off", url: email().webUrl("/time-off") },
    });
  }
}

// HR passed a pending request on: tell the employee, and the new approver
async function notifyReassigned(company, request) {
  const type = await request.getType();
  const us = await people([request.user_id, request.approver_id]);
  const employee = byId(us, request.user_id);
  const approver = byId(us, request.approver_id);
  if (employee && employee.status === "active") {
    await email().sendEmail(company, employee.email, "timeOffReassigned", {
      ...requestVars(request, type, employee),
      first_name: employee.first_name,
      approver: approver ? nameOf(approver) : "HR",
      button: { label: "See your time off", url: email().webUrl("/time-off") },
    });
  }
  await notifyRequested(company, request);
}

module.exports = {
  FMT,
  ACTIVE,
  blank,
  text,
  day,
  isDate,
  formatDays,
  longDate,
  whenText,
  todayIn,
  seesAll,
  settings,
  checkType,
  holidaysBetween,
  checkHoliday,
  countDays,
  leaveYear,
  allowanceFor,
  startDateOf,
  balanceFor,
  balancesFor,
  checkRequest,
  checkDocument,
  canView,
  canDecide,
  canCancel,
  canReassign,
  findVisible,
  firstApprover,
  hrPeople,
  waitingFor,
  notify,
  notifyRequested,
  notifyDecided,
  notifyRecorded,
  notifyWithdrawn,
  notifyCancelled,
  notifyReassigned,
};

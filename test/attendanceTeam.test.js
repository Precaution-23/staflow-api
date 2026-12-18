const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const attendance = require("../src/helpers/attendance");
const jobs = require("../src/jobs/attendance");

let api;
let acme;
let company;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner (sees everyone), Kofi (leads Sales), Efua and Yaw (in Sales)
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => Number(acme.staff[i].user.id);
const emailOf = (i) => acme.staff[i].user.email;
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const entry = (userId, inAt, outAt, extra = {}) =>
  asAcme(() =>
    models.AttendanceEntry.create({ user_id: userId, date: inAt.slice(0, 10), clock_in_at: inAt, clock_out_at: outAt, in_where: "site", ...extra }),
  );

const TODAY = `query ($d: ID) { attendanceToday(department_id: $d) {
  date counts { people in clocked late not_in on_leave away }
  people { user { id } status first_in open late clocks in_where } } }`;
const REGISTER = `query ($f: String!, $t: String!) { attendanceRegister(from: $f, to: $t) {
  days { date workday holiday }
  people { user { id } cells { date status leave_type holiday minutes } totals { present late left_early absent on_leave minutes } } } }`;
const REQUEST = `mutation ($d: String!, $e: ID, $i: String!, $o: String, $r: String!) {
  requestAttendanceCorrection(date: $d, entry_id: $e, clock_in: $i, clock_out: $o, reason: $r) {
    id status clock_in_at clock_out_at approver { id } } }`;
const DECIDE = `mutation ($id: ID!, $a: Boolean!, $n: String) { decideAttendanceCorrection(id: $id, approve: $a, note: $n) { id status decided_by { id } } }`;
const WAITING = `query ($s: String) { attendanceCorrections(scope: $s) { id user { id } can_decide } }`;
const MINE = `query ($f: String!, $t: String!) { myAttendance(from: $f, to: $t) { date minutes auto_closed entries { id clock_in_at clock_out_at auto_closed corrected } } }`;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  const dept = ok(await api.gql(`mutation { createDepartment(name: "Sales") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: dept.id, u: [idOf(0), idOf(1), idOf(2)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: dept.id, u: idOf(0) }, owner()));
  company = await asAcme(() => models.Company.findByPk(acme.company.id));
  // Everyone started at the start of the year
  await asAcme(async () => {
    for (const u of [acme.owner.user.id, idOf(0), idOf(1), idOf(2)]) {
      const p = await models.EmployeeProfile.forUser(u);
      p.start_date = "2026-01-01";
      await p.save();
    }
  });
});

after(async () => {
  await api.close();
  await sequelize.close();
});

test("the Today board: HR sees everyone, a manager their team, others nobody", async () => {
  ok(await api.gql(`mutation { clockIn { id } }`, {}, as(1)));
  const board = ok(await api.gql(TODAY, {}, owner())).attendanceToday;
  assert.equal(board.counts.people, 4);
  assert.equal(board.counts.in, 1);
  const efua = board.people.find((p) => Number(p.user.id) === idOf(1));
  assert.equal(efua.open, true);
  assert.equal(efua.clocks, 1);
  // Today's status hangs on the time of day: not_in, then absent once work hours end
  const yaw = board.people.find((p) => Number(p.user.id) === idOf(2));
  assert.ok(["not_in", "absent", "weekend", "holiday"].includes(yaw.status), yaw.status);

  const team = ok(await api.gql(TODAY, {}, as(0))).attendanceToday;
  assert.deepEqual(team.people.map((p) => Number(p.user.id)).sort(), [idOf(1), idOf(2)].sort());
  assert.match(err(await api.gql(TODAY, {}, as(1))), /permission to see other people's attendance/);
  ok(await api.gql(`mutation { clockOut { id } }`, {}, as(1)));
});

test("today: not in yet until the work day ends, then absent", async () => {
  const team = require("../src/helpers/attendanceTeam");
  const today = attendance.todayIn(company);
  const efua = await asAcme(() => models.User.findByPk(idOf(1)));
  const status = async (hhmm) =>
    (await asAcme(() => team.cells([efua], company, { from: today, to: today }, new Date(`${today}T${hhmm}:00Z`)))).byUser.get(idOf(1))[0].status;
  const working = (await asAcme(() => attendance.rules())).working.includes(attendance.weekdayOf(today));
  if (!working) return;
  // Efua clocked in today in the first test; look at a day she didn't
  await asAcme(() => models.AttendanceEntry.destroy({ where: { user_id: idOf(1), date: today } }));
  assert.equal(await status("07:00"), "not_in");
  assert.equal(await status("16:59"), "not_in");
  assert.equal(await status("17:00"), "absent");
});

test("the register: present, late, left early, absent, on leave, holiday and weekend", async () => {
  // Mon 2 – Sun 8 Mar 2026, work hours 08:00–17:00 with 10 minutes' grace
  const yaw = idOf(2);
  await entry(yaw, "2026-03-02T08:00:00Z", "2026-03-02T17:00:00Z"); // Mon present
  await entry(yaw, "2026-03-03T09:00:00Z", "2026-03-03T15:00:00Z"); // Tue late and left early
  // Wed: nothing, absent. Thu: annual leave. Fri 6 March: Independence Day
  await asAcme(async () => {
    const annual = await models.TimeOffType.findOne({ where: { name: "Annual" } });
    await models.TimeOffRequest.create({ user_id: yaw, type_id: annual.id, start_date: "2026-03-05", end_date: "2026-03-05", days: 1, status: "approved" });
  });

  const reg = ok(await api.gql(REGISTER, { f: "2026-03-02", t: "2026-03-08" }, owner())).attendanceRegister;
  assert.equal(reg.days.length, 7);
  assert.equal(reg.days.find((d) => d.date === "2026-03-06").holiday, "Independence Day");
  const row = reg.people.find((p) => Number(p.user.id) === yaw);
  assert.deepEqual(
    row.cells.map((c) => c.status),
    ["present", "late", "absent", "on_leave", "holiday", "weekend", "weekend"],
  );
  assert.equal(row.cells[3].leave_type, "Annual");
  assert.deepEqual(row.totals, { present: 2, late: 1, left_early: 1, absent: 1, on_leave: 1, minutes: 540 + 360 });

  // Before someone started: not_started, not absent
  await asAcme(async () => {
    const p = await models.EmployeeProfile.forUser(idOf(1));
    p.start_date = "2026-03-04";
    await p.save();
  });
  const efua = ok(await api.gql(REGISTER, { f: "2026-03-02", t: "2026-03-04" }, owner())).attendanceRegister.people.find((p) => Number(p.user.id) === idOf(1));
  assert.deepEqual(efua.cells.map((c) => c.status), ["not_started", "not_started", "absent"]);

  assert.equal(err(await api.gql(REGISTER, { f: "2026-03-01", t: "2026-04-15" }, owner())), "Choose 31 days or fewer");
  // Before the company's first clock-in nobody is absent: it wasn't using attendance
  const before = ok(await api.gql(REGISTER, { f: "2026-02-26", t: "2026-02-27" }, owner())).attendanceRegister.people.find((p) => Number(p.user.id) === yaw);
  assert.deepEqual(before.cells.map((c) => c.status), ["not_started", "not_started"]);
  // A manager sees their team only; a day of theirs, and nobody else's
  const theirs = ok(await api.gql(REGISTER, { f: "2026-03-02", t: "2026-03-02" }, as(0))).attendanceRegister;
  assert.equal(theirs.people.length, 2);
  const DAY = `query ($u: ID!, $d: String!) { attendanceDay(user_id: $u, date: $d) { status entries { id } } }`;
  assert.equal(ok(await api.gql(DAY, { u: yaw, d: "2026-03-02" }, as(0))).attendanceDay.entries.length, 1);
  assert.match(err(await api.gql(DAY, { u: acme.owner.user.id, d: "2026-03-02" }, as(0))), /permission/);
});

test("corrections: checked, sent to the manager, approved into a clock-in", async () => {
  const today = attendance.todayIn(company);
  const day = addDays(today, -3);
  const ask = (vars, token = as(1)) => api.gql(REQUEST, { d: day, r: "Forgot my phone", i: "08:05", o: "17:00", ...vars }, token);

  assert.equal(err(await ask({ d: addDays(today, 1) })), "Choose today or an earlier day");
  assert.equal(err(await ask({ d: addDays(today, -90) })), "Corrections go back 60 days");
  assert.equal(err(await ask({ i: "8am" })), "Use a time like 08:30");
  assert.equal(err(await ask({ o: "07:00" })), "Clocking out comes after clocking in");
  assert.equal(err(await ask({ o: null })), "Add when you clocked out");
  assert.equal(err(await ask({ r: " " })), "Say what happened");

  const c = ok(await ask({})).requestAttendanceCorrection;
  assert.equal(c.status, "pending");
  assert.equal(Number(c.approver.id), idOf(0));
  const mail = await waitForEmail(emailOf(0), "attendanceCorrectionRequested");
  assert.match(mail.html, /add a clock-in they missed/);
  assert.match(mail.html, /08:05 to 17:00/);
  assert.equal(err(await ask({})), "You've already asked for a correction to this; cancel it to ask again");

  // Kofi (her manager) and HR see it; Yaw doesn't; Efua can't decide her own
  assert.deepEqual(ok(await api.gql(WAITING, {}, as(0))).attendanceCorrections.map((w) => w.id), [c.id]);
  assert.equal(ok(await api.gql(WAITING, { s: "all" }, owner())).attendanceCorrections.length, 1);
  assert.deepEqual(ok(await api.gql(WAITING, {}, as(2))).attendanceCorrections, []);
  assert.equal(err(await api.gql(DECIDE, { id: c.id, a: true }, as(1))), "You can't decide this correction");
  assert.equal(err(await api.gql(DECIDE, { id: c.id, a: false }, as(0))), "Say why, so they know");

  const done = ok(await api.gql(DECIDE, { id: c.id, a: true }, as(0))).decideAttendanceCorrection;
  assert.equal(done.status, "approved");
  assert.match((await waitForEmail(emailOf(1), "attendanceCorrectionDecided")).subject, /approved/);
  const days = ok(await api.gql(MINE, { f: day, t: day }, as(1))).myAttendance;
  assert.equal(days[0].minutes, 535);
  assert.equal(days[0].entries[0].corrected, true);
  assert.equal(err(await api.gql(DECIDE, { id: c.id, a: true }, as(0))), "That correction has already been decided");

  // Overlapping that time now is refused
  assert.equal(err(await ask({ i: "12:00", o: "13:00" })), "Those times overlap another clock-in that day");
});

test("a forgotten clock-out is closed at the end of the day, and can be corrected", async () => {
  const today = attendance.todayIn(company);
  const day = addDays(today, -2);
  const yaw = idOf(2);
  const open = await entry(yaw, `${day}T09:00:00Z`, null);
  const todays = await entry(idOf(0), `${today}T00:01:00Z`, null);

  assert.equal((await jobs.runDaily(Number(acme.company.id), today)).closed, 1);
  await asAcme(async () => {
    await open.reload();
    await todays.reload();
  });
  assert.equal(open.clock_out_at.toISOString(), `${day}T17:00:00.000Z`);
  assert.equal(open.auto_closed, true);
  assert.equal(todays.clock_out_at, null);
  const mail = await waitForEmail(acme.staff[2].user.email, "attendanceAutoClosed");
  assert.match(mail.html, /in at 09:00, closed at 17:00/);

  // Yaw fixes it; with no note HR can't decline; HR approves
  const c = ok(await api.gql(REQUEST, { d: day, e: open.id, i: "09:00", o: "18:30", r: "Stayed for a client call" }, as(2))).requestAttendanceCorrection;
  const done = ok(await api.gql(DECIDE, { id: c.id, a: true }, owner())).decideAttendanceCorrection;
  assert.equal(Number(done.decided_by.id), Number(acme.owner.user.id));
  const fixed = ok(await api.gql(MINE, { f: day, t: day }, as(2))).myAttendance[0];
  assert.equal(fixed.entries[0].clock_out_at, `${day}T18:30:00.000Z`);
  assert.equal(fixed.entries[0].auto_closed, false);

  // Declined with a note; cancelled before it's decided
  const again = ok(await api.gql(REQUEST, { d: day, e: open.id, i: "08:00", o: "18:30", r: "Earlier really" }, as(2))).requestAttendanceCorrection;
  assert.equal(ok(await api.gql(DECIDE, { id: again.id, a: false, n: "The gate log says 9" }, owner())).decideAttendanceCorrection.status, "declined");
  const last = ok(await api.gql(REQUEST, { d: day, e: open.id, i: "08:30", o: "18:30", r: "Half eight" }, as(2))).requestAttendanceCorrection;
  const CANCEL = `mutation ($id: ID!) { cancelAttendanceCorrection(id: $id) { status } }`;
  assert.match(err(await api.gql(CANCEL, { id: last.id }, as(1))), /no longer exists/);
  assert.equal(ok(await api.gql(CANCEL, { id: last.id }, as(2))).cancelAttendanceCorrection.status, "cancelled");
  const mine = ok(await api.gql(`{ myAttendanceCorrections { status } }`, {}, as(2))).myAttendanceCorrections;
  assert.deepEqual(mine.map((m) => m.status), ["cancelled", "declined", "approved"]);
});

test("the attendance report: days, hours and the attendance rate per person", async () => {
  // The week the register test set up: Yaw present Mon, late and early Tue,
  // absent Wed, on leave Thu, a holiday Fri
  const REPORT = `query ($f: String, $t: String) { report(key: "attendance", from: $f, to: $t) { columns { key } rows summary { label value } charts { title format labels series { data } } } }`;
  const r = ok(await api.gql(REPORT, { f: "2026-03-02", t: "2026-03-08" }, owner())).report;
  const yaw = r.rows.find((row) => row.name === acme.staff[2].user.first_name + " " + "Boateng");
  assert.deepEqual(
    { expected: yaw.expected, present: yaw.present, late: yaw.late, left_early: yaw.left_early, absent: yaw.absent, on_leave: yaw.on_leave, hours: yaw.hours, rate: yaw.rate },
    { expected: 3, present: 2, late: 1, left_early: 1, absent: 1, on_leave: 1, hours: 15, rate: 67 },
  );
  assert.ok(r.summary.find((s) => s.label === "Days absent"));
  assert.deepEqual(r.charts[0].labels, ["Present", "Late", "Left early", "Absent", "On leave"]);
  const late = r.charts.find((c) => c.title === "Late arrivals by day of the week");
  assert.deepEqual([late.labels, late.series[0].data], [["Mon", "Tue", "Wed", "Thu", "Fri"], [0, 1, 0, 0, 0]]);
  assert.equal(r.charts.find((c) => c.title === "Attendance by department")?.format ?? "percent", "percent");

  // In the list for HR; not for someone without attendance.manage
  const keys = (t) => api.gql(`{ reports { key } }`, {}, t);
  assert.ok(ok(await keys(owner())).reports.some((x) => x.key === "attendance"));
  assert.match(err(await api.gql(REPORT, { f: "2026-03-02", t: "2026-03-08" }, as(0))), /permission/);
  assert.equal(err(await api.gql(REPORT, { f: "2025-01-01", t: "2026-03-08" }, owner())), "Choose a year or less");
});

test("the morning email: HR hears about everyone, a manager about their team", async () => {
  const team = require("../src/helpers/attendanceTeam");
  const { outbox } = require("../src/helpers/email");
  outbox.length = 0;
  // Wednesday 4 March: about Tuesday 3rd, when Yaw was late and left early
  // and Kofi and the owner didn't clock in
  assert.equal(await asAcme(() => team.lastWorkingDay("2026-03-04")), "2026-03-03");
  // Monday looks back to Friday… unless Friday was a holiday (6 March): Thursday
  assert.equal(await asAcme(() => team.lastWorkingDay("2026-03-09")), "2026-03-05");

  const sent = await asAcme(() => team.morningDigest(company, "2026-03-04"));
  assert.equal(sent.day, "2026-03-03");
  const toKofi = await waitForEmail(emailOf(0), "attendanceDigest");
  assert.match(toKofi.subject, /Attendance for Tue,? 3 Mar: 1 person to look at/);
  assert.match(toKofi.html, /late, in at 09:00; left early, out at 15:00/);
  assert.doesNotMatch(toKofi.html, /absent/);
  const toOwner = await waitForEmail(acme.owner.user.email, "attendanceDigest");
  assert.match(toOwner.html, /Kofi Mensah<\/strong>: absent/);
  assert.match(toOwner.html, /late, in at 09:00/);
  // Efua hadn't started yet; nobody else gets one
  assert.equal(outbox.filter((m) => m.key === "attendanceDigest").length, 2);

  // Not on a weekend, and not when HR turns it off
  assert.deepEqual(await asAcme(() => team.morningDigest(company, "2026-03-07")), { day: null, emails: 0 });
  ok(await api.gql(`mutation { updateAttendanceSettings(manager_digest: false) { manager_digest } }`, {}, owner()));
  assert.deepEqual(await asAcme(() => team.morningDigest(company, "2026-03-04")), { day: null, emails: 0 });
  ok(await api.gql(`mutation { updateAttendanceSettings(manager_digest: true) { manager_digest } }`, {}, owner()));
});

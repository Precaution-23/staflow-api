const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");
const jobs = require("../src/jobs/timeOff");

let api;
let acme;
let bolt;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner, then Kofi (lead of Sales), Efua and Yaw (in Sales), Akosua (no department)
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const emailOf = (i) => acme.staff[i].user.email;

const TYPES = `{ timeOffTypes { id name days_per_year day_count } }`;
const REQUEST = `mutation ($i: TimeOffRequestInput!, $u: ID) { requestTimeOff(input: $i, user_id: $u) {
  id status days waiting_on approver { id } recorded can_decide can_withdraw } }`;
const APPROVE = `mutation ($id: ID!, $n: String) { approveTimeOffRequest(id: $id, note: $n) { id status waiting_on manager_approved_by { id } decided_by { id } } }`;
const DECLINE = `mutation ($id: ID!, $n: String!) { declineTimeOffRequest(id: $id, note: $n) { id status decision_note } }`;
const BALANCES = `query ($u: ID, $on: String) { timeOffBalances(user_id: $u, on: $on) {
  leave_year year_start year_end balances { type { name } allowance part_year extra used pending left available } } }`;
const APPROVALS = `query ($s: String) { timeOffApprovals(scope: $s) { id user { id } } }`;
const SETTINGS = `mutation ($w: [Int!], $l: String, $t: Boolean) { updateTimeOffSettings(working_days: $w, leave_year: $l, two_step: $t) { working_days leave_year two_step } }`;

let annual;
let sick;
let hrRole;

const asCompany = (companyId, fn) => tenancy.runAs({ companyId: Number(companyId) }, fn);
const setStart = (userId, date) =>
  asCompany(acme.company.id, async () => {
    const p = await models.EmployeeProfile.forUser(userId);
    p.start_date = date;
    await p.save();
  });
const balanceOf = (data, name) => data.timeOffBalances.balances.find((b) => b.type.name === name);
const annualRequest = (start, end, extra = {}) => ({ type_id: annual.id, start_date: start, end_date: end, ...extra });

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 4 });
  bolt = await companyWithStaff(api, { name: "Bolt", staff: 1 });

  // Sales, led by Kofi, with Efua and Yaw
  const dept = ok(await api.gql(`mutation { createDepartment(name: "Sales") { id } }`, {}, owner())).createDepartment;
  ok(
    await api.gql(
      `mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`,
      { d: dept.id, u: [idOf(0), idOf(1), idOf(2)] },
      owner(),
    ),
  );
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: dept.id, u: idOf(0) }, owner()));

  const types = ok(await api.gql(TYPES, {}, as(1))).timeOffTypes;
  annual = types.find((t) => t.name === "Annual");
  sick = types.find((t) => t.name === "Sick");
  hrRole = ok(await api.gql(`{ roles { id key } }`, {}, owner())).roles.find((r) => r.key === "hr_admin");

  for (const i of [0, 1, 2, 3]) await setStart(idOf(i), "2026-01-05");
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("a new company starts with Annual and Sick, Ghana's holidays and one-step approval", async () => {
  assert.deepEqual(
    ok(await api.gql(TYPES, {}, as(1))).timeOffTypes.map((t) => [t.name, t.days_per_year, t.day_count]),
    [["Annual", 15, "working"], ["Sick", 5, "working"]],
  );
  const holidays = ok(await api.gql(`{ publicHolidays(year: 2027) { date name recurring } }`, {}, as(1))).publicHolidays;
  assert.equal(holidays.length, 9);
  assert.equal(holidays[0].name, "New Year's Day");
  assert.equal(holidays[0].date, "2027-01-01");
  assert.deepEqual(ok(await api.gql(`{ timeOffSettings { working_days leave_year two_step } }`, {}, as(1))).timeOffSettings, {
    working_days: [1, 2, 3, 4, 5],
    leave_year: "anniversary",
    two_step: false,
  });

  // Only timeoff.settings changes them
  assert.match(err(await api.gql(SETTINGS, { t: true }, as(1))), /permission to change time off settings/);
  assert.match(err(await api.gql(`mutation { createTimeOffType(input: { name: "Study" }) { id } }`, {}, as(1))), /permission/);
});

test("days skip weekends and holidays; half days count a half", async () => {
  const COUNT = `query ($t: ID!, $s: String!, $e: String!, $sh: Boolean, $eh: Boolean) {
    timeOffDayCount(type_id: $t, start_date: $s, end_date: $e, start_half_day: $sh, end_half_day: $eh) { days non_working_days holidays { name } } }`;
  // Mon 25 Dec 2028 (Christmas) to Fri 29th, Tuesday is Boxing Day
  const xmas = ok(await api.gql(COUNT, { t: annual.id, s: "2028-12-25", e: "2028-12-31" }, as(1))).timeOffDayCount;
  assert.equal(xmas.days, 3);
  assert.equal(xmas.non_working_days, 2);
  assert.deepEqual(xmas.holidays.map((h) => h.name), ["Christmas Day", "Boxing Day"]);

  const halves = ok(await api.gql(COUNT, { t: annual.id, s: "2027-02-08", e: "2027-02-12", sh: true, eh: true }, as(1))).timeOffDayCount;
  assert.equal(halves.days, 4);
  const one = ok(await api.gql(COUNT, { t: annual.id, s: "2027-02-08", e: "2027-02-08", eh: true }, as(1))).timeOffDayCount;
  assert.equal(one.days, 0.5);
});

test("a request goes to the manager, who approves it; the balance follows", async () => {
  // Efua asks; Kofi leads Sales so he decides
  const r = ok(await api.gql(REQUEST, { i: annualRequest("2027-02-08", "2027-02-12", { reason: "Family visit" }) }, as(1))).requestTimeOff;
  assert.equal(r.status, "pending");
  assert.equal(r.days, 5);
  assert.equal(r.waiting_on, "manager");
  assert.equal(r.approver.id, idOf(0));
  assert.equal(r.can_decide, false);
  assert.equal(r.can_withdraw, true);
  const mail = await waitForEmail(emailOf(0), "timeOffRequested");
  assert.equal(mail.vars.days, "5 days");

  let b = balanceOf(ok(await api.gql(BALANCES, { on: "2027-02-08" }, as(1))), "Annual");
  assert.deepEqual([b.allowance, b.used, b.pending, b.left, b.available], [15, 0, 5, 15, 10]);

  // Yaw (same team, not the approver) can't decide it, or even open it
  assert.match(err(await api.gql(APPROVE, { id: r.id }, as(2))), /not found/);
  // Kofi sees it waiting, with no clashes yet
  const waiting = ok(await api.gql(APPROVALS, {}, as(0))).timeOffApprovals;
  assert.deepEqual(waiting.map((w) => w.id), [r.id]);
  assert.equal(ok(await api.gql(`{ timeOffApprovalCount }`, {}, as(0))).timeOffApprovalCount, 1);

  const done = ok(await api.gql(APPROVE, { id: r.id, n: "Enjoy" }, as(0))).approveTimeOffRequest;
  assert.equal(done.status, "approved");
  assert.equal(done.decided_by.id, idOf(0));
  const decided = await waitForEmail(emailOf(1), "timeOffDecided");
  assert.equal(decided.vars.outcome, "approved");

  b = balanceOf(ok(await api.gql(BALANCES, { on: "2027-02-08" }, as(1))), "Annual");
  assert.deepEqual([b.used, b.pending, b.left, b.available], [5, 0, 10, 10]);

  // Overlapping dates are refused
  assert.match(err(await api.gql(REQUEST, { i: annualRequest("2027-02-12", "2027-02-15") }, as(1))), /overlaps approved/);
});

test("the rules: notice, balance, documents, half days", async () => {
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  assert.match(err(await api.gql(REQUEST, { i: annualRequest(soon, soon) }, as(2))), /notice/);
  // 16 working days is more than the 15 Yaw has
  assert.match(err(await api.gql(REQUEST, { i: annualRequest("2027-03-01", "2027-03-22") }, as(2))), /You have 15 days of Annual leave left/);
  // Sick over 2 days needs a document
  assert.match(
    err(await api.gql(REQUEST, { i: { type_id: sick.id, start_date: "2027-03-01", end_date: "2027-03-03" } }, as(2))),
    /over 2 days needs a supporting document/,
  );
});

test("no manager: the HR queue, decided by people with approve_all", async () => {
  // Akosua has no department, so nobody manages her
  const r = ok(await api.gql(REQUEST, { i: annualRequest("2027-04-05", "2027-04-06") }, as(3))).requestTimeOff;
  assert.equal(r.waiting_on, "hr");
  assert.equal(r.approver, null);
  // The owner has every permission, so is HR and gets the email
  await waitForEmail(acme.owner.user.email, "timeOffRequested");

  // Kofi has nothing to do with it
  assert.match(err(await api.gql(APPROVE, { id: r.id }, as(0))), /not found/);

  // Declining needs a reason
  assert.match(err(await api.gql(DECLINE, { id: r.id, n: " " }, owner())), /Say why/);
  const declined = ok(await api.gql(DECLINE, { id: r.id, n: "Busy week" }, owner())).declineTimeOffRequest;
  assert.equal(declined.status, "declined");
  assert.equal((await waitForEmail(emailOf(3), "timeOffDecided")).vars.outcome, "declined");
});

test("two steps: the manager approves, then HR confirms", async () => {
  ok(await api.gql(SETTINGS, { t: true }, owner()));
  try {
    const r = ok(await api.gql(REQUEST, { i: annualRequest("2027-05-03", "2027-05-04") }, as(2))).requestTimeOff;
    assert.equal(r.approver.id, idOf(0));

    outbox.length = 0;
    const step1 = ok(await api.gql(APPROVE, { id: r.id, n: "Fine by me" }, as(0))).approveTimeOffRequest;
    assert.equal(step1.status, "pending");
    assert.equal(step1.waiting_on, "hr");
    assert.equal(step1.manager_approved_by.id, idOf(0));
    const toHr = await waitForEmail(acme.owner.user.email, "timeOffRequested");
    assert.match(toHr.vars.manager_html, /has approved it/);
    // Kofi can still see it, but not decide it again
    assert.match(err(await api.gql(APPROVE, { id: r.id }, as(0))), /can't decide/);

    const step2 = ok(await api.gql(APPROVE, { id: r.id }, owner())).approveTimeOffRequest;
    assert.equal(step2.status, "approved");
  } finally {
    ok(await api.gql(SETTINGS, { t: false }, owner()));
  }
});

test("HR with approve_all can decide anything; their approval is final", async () => {
  ok(await api.gql(`mutation ($u: ID!, $r: [ID!]!) { setUserRoles(user_id: $u, role_ids: $r) { id } }`, { u: idOf(3), r: [hrRole.id] }, owner()));
  const r = ok(await api.gql(REQUEST, { i: annualRequest("2027-06-07", "2027-06-07") }, as(1))).requestTimeOff;
  const all = ok(await api.gql(APPROVALS, { s: "all" }, as(3))).timeOffApprovals;
  assert.ok(all.some((x) => x.id === r.id));
  assert.equal(ok(await api.gql(APPROVE, { id: r.id }, as(3))).approveTimeOffRequest.status, "approved");

  // But never their own (only the owner, who has nobody above them, can)
  const own = ok(await api.gql(REQUEST, { i: annualRequest("2027-06-14", "2027-06-14") }, as(3))).requestTimeOff;
  assert.equal(own.can_decide, false);
  assert.match(err(await api.gql(APPROVE, { id: own.id }, as(3))), /can't decide/);
  ok(await api.gql(`mutation ($id: ID!) { withdrawTimeOffRequest(id: $id) { status } }`, { id: own.id }, as(3)));
});

test("HR records time off: no notice or balance rules, approved at once", async () => {
  const past = { type_id: sick.id, start_date: "2026-11-02", end_date: "2026-11-04" };
  // A sick note is still needed over 2 days, so record 2
  const r = ok(await api.gql(REQUEST, { i: { ...past, end_date: "2026-11-03" }, u: idOf(2) }, owner())).requestTimeOff;
  assert.equal(r.status, "approved");
  assert.equal(r.recorded, true);
  await waitForEmail(emailOf(2), "timeOffRecorded");

  // Staff can't record for others
  assert.match(err(await api.gql(REQUEST, { i: past, u: idOf(1) }, as(2))), /permission to record/);

  // HR can go over the balance
  const big = ok(await api.gql(REQUEST, { i: annualRequest("2027-07-05", "2027-07-30"), u: idOf(2) }, owner())).requestTimeOff;
  assert.equal(big.days, 20);
  const b = balanceOf(ok(await api.gql(BALANCES, { u: idOf(2), on: "2027-07-05" }, owner())), "Annual");
  assert.equal(b.left, -7); // 15 - 20 - 2 (the two-step request above)
  ok(await api.gql(`mutation ($id: ID!) { cancelTimeOffRequest(id: $id) { status } }`, { id: big.id }, owner()));
  await waitForEmail(emailOf(2), "timeOffCancelledForEmployee");
});

test("HR adds and removes days, as many times as needed", async () => {
  const ADD = `mutation ($u: ID!, $t: ID!, $d: Float!, $r: String!) { addTimeOffAdjustment(user_id: $u, type_id: $t, days: $d, reason: $r) { id days year_start } }`;
  const a1 = ok(await api.gql(ADD, { u: idOf(3), t: annual.id, d: 2, r: "Worked the launch weekend" }, owner())).addTimeOffAdjustment;
  ok(await api.gql(ADD, { u: idOf(3), t: annual.id, d: 1.5, r: "Long service" }, owner()));
  ok(await api.gql(ADD, { u: idOf(3), t: annual.id, d: -0.5, r: "Correction" }, owner()));
  assert.equal(a1.year_start, "2026-01-05");

  const list = ok(await api.gql(`query ($u: ID) { timeOffAdjustments(user_id: $u) { days reason } }`, { u: idOf(3) }, owner())).timeOffAdjustments;
  assert.equal(list.length, 3);
  const b = balanceOf(ok(await api.gql(BALANCES, { u: idOf(3), on: "2026-06-01" }, owner())), "Annual");
  assert.equal(b.extra, 3);

  assert.match(err(await api.gql(ADD, { u: idOf(3), t: annual.id, d: 0.3, r: "x" }, owner())), /whole or half/);
  assert.match(err(await api.gql(ADD, { u: idOf(3), t: annual.id, d: 1, r: " " }, owner())), /Say why/);
  assert.match(err(await api.gql(ADD, { u: idOf(1), t: annual.id, d: 1, r: "x" }, as(1))), /permission/);
  ok(await api.gql(`mutation ($id: ID!) { deleteTimeOffAdjustment(id: $id) }`, { id: a1.id }, owner()));
});

test("leave years: anniversary needs a start date; calendar years give part of the allowance", async () => {
  // The owner has no start date: no anniversary leave year
  assert.deepEqual(ok(await api.gql(BALANCES, {}, owner())).timeOffBalances.balances, []);

  ok(await api.gql(SETTINGS, { l: "calendar" }, owner()));
  try {
    // Started 5 Jan 2026: 361 of 365 days, so 15 × 361/365 = 14.8, to 15
    let b = balanceOf(ok(await api.gql(BALANCES, { u: idOf(1), on: "2026-06-01" }, owner())), "Annual");
    assert.equal(b.allowance, 15);
    await setStart(idOf(1), "2027-07-01");
    // Starting 1 July 2027: 184 of 365 days, 7.6 to the nearest half day
    const data = ok(await api.gql(BALANCES, { u: idOf(1), on: "2027-08-01" }, owner()));
    assert.equal(data.timeOffBalances.year_start, "2027-01-01");
    b = balanceOf(data, "Annual");
    assert.equal(b.allowance, 7.5);
    assert.equal(b.part_year, true);
    // No start date: the full allowance
    b = balanceOf(ok(await api.gql(BALANCES, {}, owner())), "Annual");
    assert.equal(b.allowance, 15);
  } finally {
    await setStart(idOf(1), "2026-01-05");
    ok(await api.gql(SETTINGS, { l: "anniversary" }, owner()));
  }
});

test("who's off: colleagues see that someone is off, not why", async () => {
  const WHO = `{ whoIsOff(start_date: "2027-02-01", end_date: "2027-02-28") { id user { id } type { name } status } }`;
  // Efua's approved Annual leave in February
  const mine = ok(await api.gql(WHO, {}, as(1))).whoIsOff.find((a) => a.user.id === idOf(1));
  assert.equal(mine.type.name, "Annual");
  const theirs = ok(await api.gql(WHO, {}, as(2))).whoIsOff.find((a) => a.user.id === idOf(1));
  assert.equal(theirs.type, null);
  const manager = ok(await api.gql(WHO, {}, as(0))).whoIsOff.find((a) => a.user.id === idOf(1));
  assert.equal(manager.type.name, "Annual");

  // Pending requests only show to those who see details
  const r = ok(await api.gql(REQUEST, { i: annualRequest("2027-02-22", "2027-02-23") }, as(2))).requestTimeOff;
  assert.ok(!ok(await api.gql(WHO, {}, as(1))).whoIsOff.some((a) => a.id === r.id));
  assert.ok(ok(await api.gql(WHO, {}, as(0))).whoIsOff.some((a) => a.id === r.id));

  // Kofi sees Efua's leave as a clash when deciding Yaw's overlapping request
  const clash = ok(await api.gql(REQUEST, { i: annualRequest("2027-02-10", "2027-02-10") }, as(2))).requestTimeOff;
  const view = ok(await api.gql(`query ($id: ID!) { timeOffRequest(id: $id) { clashes { user { id } } } }`, { id: clash.id }, as(0)));
  assert.deepEqual(view.timeOffRequest.clashes.map((c) => c.user.id), [idOf(1)]);
});

test("companies never see each other's time off", async () => {
  const theirs = ok(await api.gql(TYPES, {}, bolt.staff[0].access_token)).timeOffTypes;
  assert.notEqual(theirs[0].id, annual.id);
  assert.match(
    err(await api.gql(REQUEST, { i: annualRequest("2027-02-08", "2027-02-08") }, bolt.staff[0].access_token)),
    /Choose a type of leave/,
  );
  const who = ok(await api.gql(`{ whoIsOff(start_date: "2027-01-01", end_date: "2027-12-31") { id } }`, {}, bolt.owner.access_token));
  assert.deepEqual(who.whoIsOff, []);
});

test("jobs: approver reminders 2 days on, and the Monday digest", async () => {
  const r = ok(await api.gql(REQUEST, { i: annualRequest("2027-09-06", "2027-09-06") }, as(1))).requestTimeOff;
  const made = new Date(Date.now() - 2 * 86400000);
  await asCompany(acme.company.id, () => models.TimeOffRequest.update({ createdAt: made }, { where: { id: r.id }, silent: true }));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date());

  outbox.length = 0;
  const company = await asCompany(acme.company.id, () => models.Company.findByPk(acme.company.id));
  const out = await asCompany(acme.company.id, () => jobs.remindApprovers(company, today));
  assert.ok(out.requests >= 1);
  assert.ok(outbox.some((m) => m.to === emailOf(0) && m.key === "timeOffApprovalReminder"));

  // The week of Efua's February leave
  const digest = await asCompany(acme.company.id, () => jobs.weeklyDigest(company, "2027-02-08"));
  assert.ok(digest.off >= 1);
  assert.ok(outbox.some((m) => m.key === "timeOffWeeklyDigest" && m.to === acme.owner.user.email));
});

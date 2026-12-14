const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const attendance = require("../src/helpers/attendance");

let api;
let acme;
let bolt;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const asCompany = (company, fn) => tenancy.runAs({ companyId: Number(company.company.id) }, fn);

// Accra, Independence Square, and about 1 km away
const OFFICE = { lat: 5.5475, lng: -0.1935 };
const FAR = { lat: 5.5565, lng: -0.1935 };

const SETTINGS = `mutation ($s: String, $e: String, $g: Int, $a: Boolean, $n: [String!]) {
  updateAttendanceSettings(start_time: $s, end_time: $e, grace_minutes: $g, allow_away: $a, office_networks: $n) {
    start_time end_time grace_minutes allow_away office_networks } }`;
const SITE = `mutation ($id: ID, $n: String, $lat: Float, $lng: Float, $r: Int) {
  saveAttendanceSite(id: $id, name: $n, latitude: $lat, longitude: $lng, radius_m: $r) { id name latitude longitude radius_m active } }`;
const CLOCK_IN = `mutation ($lat: Float, $lng: Float, $acc: Float, $note: String) {
  clockIn(latitude: $lat, longitude: $lng, accuracy: $acc, note: $note) { id date clock_in_at clock_out_at in_where in_site note } }`;
const CLOCK_OUT = `mutation ($lat: Float, $lng: Float) { clockOut(latitude: $lat, longitude: $lng) { id clock_out_at out_where out_site } }`;
const NOW = `query { attendanceNow { clocked_in { id } today minutes_today entries { id } } }`;
const MINE = `query ($f: String!, $t: String!) { myAttendance(from: $f, to: $t) {
  date first_in last_out open minutes workday late left_early away entries { id } } }`;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 2 });
  bolt = await companyWithStaff(api, { name: "Bolt", staff: 1 });
});

after(async () => {
  await api.close();
  await sequelize.close();
});

test("local dates, distances and office networks", () => {
  const accra = { timezone: "Africa/Accra" };
  const tokyo = { timezone: "Asia/Tokyo" };
  const at = new Date("2026-03-02T22:30:00Z");
  assert.deepEqual(attendance.local(at, accra), { date: "2026-03-02", minutes: 22 * 60 + 30 });
  assert.deepEqual(attendance.local(at, tokyo), { date: "2026-03-03", minutes: 7 * 60 + 30 });
  const d = attendance.distance(OFFICE.lat, OFFICE.lng, FAR.lat, FAR.lng);
  assert.ok(d > 950 && d < 1050, `${d}`);
  assert.ok(attendance.onNetwork("192.168.1.40", ["192.168.1.0/24"]));
  assert.ok(attendance.onNetwork("::ffff:41.66.10.5", ["41.66.10.5"]));
  assert.ok(!attendance.onNetwork("192.168.2.40", ["192.168.1.0/24"]));
  assert.equal(attendance.parseNetwork("300.1.1.1"), null);
  assert.equal(attendance.parseNetwork("10.0.0.0/33"), null);
});

test("settings: HR only, checked, and office networks hidden from staff", async () => {
  assert.match(err(await api.gql(SETTINGS, { g: 5 }, as(0))), /permission/);
  assert.equal(err(await api.gql(SETTINGS, { s: "8am" }, owner())), "Use a time like 08:30");
  assert.equal(err(await api.gql(SETTINGS, { s: "18:00" }, owner())), "The day must end after it starts");
  assert.equal(err(await api.gql(SETTINGS, { g: 500 }, owner())), "Use 0 to 120 minutes");
  assert.equal(err(await api.gql(SETTINGS, { n: ["10.0.0.0/8", "nope"] }, owner())), "nope isn't an IP address or range");

  const saved = ok(await api.gql(SETTINGS, { s: "08:30", e: "17:30", g: 15 }, owner())).updateAttendanceSettings;
  assert.deepEqual(saved, { start_time: "08:30", end_time: "17:30", grace_minutes: 15, allow_away: true, office_networks: [] });

  ok(await api.gql(SETTINGS, { n: ["10.1.0.0/16"] }, owner()));
  const theirs = ok(await api.gql(`{ attendanceSettings { start_time office_networks } }`, {}, as(0))).attendanceSettings;
  assert.deepEqual(theirs, { start_time: "08:30", office_networks: [] });
  ok(await api.gql(SETTINGS, { n: [] }, owner()));
});

test("offices: HR adds, changes and deletes them; each company sees its own", async () => {
  assert.match(err(await api.gql(SITE, { n: "Head office", lat: 1, lng: 1 }, as(0))), /permission/);
  assert.equal(err(await api.gql(SITE, { n: "", lat: 1, lng: 1 }, owner())), "Name is required");
  assert.equal(err(await api.gql(SITE, { n: "X", lat: 95, lng: 1 }, owner())), "Enter a latitude between -90 and 90");
  assert.equal(err(await api.gql(SITE, { n: "X", lat: 1, lng: 1, r: 10 }, owner())), "Use 25 to 5,000 metres");

  const site = ok(await api.gql(SITE, { n: "Head office", lat: OFFICE.lat, lng: OFFICE.lng }, owner())).saveAttendanceSite;
  assert.equal(site.radius_m, 150);
  const moved = ok(await api.gql(SITE, { id: site.id, r: 200 }, owner())).saveAttendanceSite;
  assert.equal(moved.radius_m, 200);
  assert.equal(moved.latitude, OFFICE.lat);

  const spare = ok(await api.gql(SITE, { n: "Spare", lat: 6, lng: 0 }, owner())).saveAttendanceSite;
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { deleteAttendanceSite(id: $id) }`, { id: spare.id }, owner())).deleteAttendanceSite, true);

  const names = (t) => api.gql(`{ attendanceSites { name } }`, {}, t);
  assert.deepEqual(ok(await names(owner())).attendanceSites, [{ name: "Head office" }]);
  assert.deepEqual(ok(await names(bolt.owner.access_token)).attendanceSites, []);
  assert.match(err(await api.gql(`mutation ($id: ID!) { deleteAttendanceSite(id: $id) }`, { id: site.id }, bolt.owner.access_token)), /no longer exists/);
});

test("clocking in and out at the office, away, and on the office network", async () => {
  // At the office
  const entry = ok(await api.gql(CLOCK_IN, { lat: OFFICE.lat + 0.0005, lng: OFFICE.lng, acc: 20, note: "Morning" }, as(0))).clockIn;
  assert.equal(entry.in_where, "site");
  assert.equal(entry.in_site, "Head office");
  assert.equal(entry.note, "Morning");
  assert.equal(err(await api.gql(CLOCK_IN, {}, as(0))), "You're already clocked in");

  const now = ok(await api.gql(NOW, {}, as(0))).attendanceNow;
  assert.equal(now.clocked_in.id, entry.id);
  assert.equal(now.entries.length, 1);

  // Away: flagged
  const out = ok(await api.gql(CLOCK_OUT, { lat: FAR.lat, lng: FAR.lng }, as(0))).clockOut;
  assert.equal(out.out_where, "away");
  assert.ok(out.clock_out_at);
  assert.equal(err(await api.gql(CLOCK_OUT, {}, as(0))), "You're not clocked in");
  assert.equal(ok(await api.gql(NOW, {}, as(0))).attendanceNow.clocked_in, null);

  // No location: unknown, allowed while away is allowed
  assert.equal(ok(await api.gql(CLOCK_IN, {}, as(1))).clockIn.in_where, "unknown");
  ok(await api.gql(CLOCK_OUT, {}, as(1)));

  // Away not allowed: refused away and without a location, fine at the office
  ok(await api.gql(SETTINGS, { a: false }, owner()));
  assert.equal(err(await api.gql(CLOCK_IN, { lat: FAR.lat, lng: FAR.lng }, as(1))), "You're not at an office. Clock in when you get there");
  assert.match(err(await api.gql(CLOCK_IN, {}, as(1))), /Your location is needed/);
  // … unless they're on the office network (the tests call from 127.0.0.1)
  ok(await api.gql(SETTINGS, { n: ["127.0.0.0/8"] }, owner()));
  assert.equal(ok(await api.gql(CLOCK_IN, {}, as(1))).clockIn.in_where, "network");
  ok(await api.gql(CLOCK_OUT, {}, as(1)));
  ok(await api.gql(SETTINGS, { a: true, n: [] }, owner()));

  // Bolt has no offices: nothing to check, so not flagged
  const bolts = ok(await api.gql(CLOCK_IN, { lat: FAR.lat, lng: FAR.lng }, bolt.staff[0].access_token)).clockIn;
  assert.equal(bolts.in_where, "unknown");
  assert.equal(err(await api.gql(SETTINGS, { a: false }, bolt.owner.access_token)), undefined);
  // … and turning away off without offices still lets people clock in
  ok(await api.gql(CLOCK_OUT, {}, bolt.staff[0].access_token));
  ok(await api.gql(CLOCK_IN, {}, bolt.staff[0].access_token));
});

test("my attendance: days, minutes, late and left early by the work hours", async () => {
  // Work hours 08:30–17:30 with 15 minutes' grace (set above); Accra is UTC
  const user = acme.staff[1].user;
  const add = (inAt, outAt, where = "site") =>
    asCompany(acme, () =>
      models.AttendanceEntry.create({ user_id: user.id, date: inAt.slice(0, 10), clock_in_at: inAt, clock_out_at: outAt, in_where: where, out_where: outAt ? where : null }),
    );
  // Mon 2 Mar: on time, two entries (lunch out), stayed till 17:30
  await add("2026-03-02T08:40:00Z", "2026-03-02T12:00:00Z");
  await add("2026-03-02T13:00:00Z", "2026-03-02T17:30:00Z");
  // Tue 3 Mar: late and left early, out away
  await add("2026-03-03T09:00:00Z", "2026-03-03T16:00:00Z", "away");
  // Sat 7 Mar: not a working day, so neither late nor early
  await add("2026-03-07T11:00:00Z", "2026-03-07T13:00:00Z");

  const days = ok(await api.gql(MINE, { f: "2026-03-01", t: "2026-03-31" }, as(1))).myAttendance;
  assert.deepEqual(
    days.map((d) => [d.date, d.minutes, d.workday, d.late, d.left_early, d.away, d.entries.length]),
    [
      ["2026-03-07", 120, false, false, false, false, 1],
      ["2026-03-03", 420, true, true, true, true, 1],
      ["2026-03-02", 200 + 270, true, false, false, false, 2],
    ],
  );
  assert.equal(days[2].first_in, "2026-03-02T08:40:00.000Z");
  assert.equal(days[2].last_out, "2026-03-02T17:30:00.000Z");

  // Only their own: Kofi sees none of these
  assert.deepEqual(ok(await api.gql(MINE, { f: "2026-03-01", t: "2026-03-31" }, as(0))).myAttendance, []);
  assert.equal(err(await api.gql(MINE, { f: "2026-03-31", t: "2026-03-01" }, as(1))), "Choose a date range");
  assert.equal(err(await api.gql(MINE, { f: "2024-01-01", t: "2026-03-01" }, as(1))), "Choose a year or less");
});

test("attendance is part of Growth and Complete, not Starter", async () => {
  const setPlan = (plan) =>
    asCompany(acme, async () => {
      const c = await models.Company.findByPk(acme.company.id);
      await c.update({ plan, status: "active" });
    });
  await setPlan("starter");
  assert.match(err(await api.gql(NOW, {}, as(0))), /Attendance isn't part/);
  await setPlan("growth");
  ok(await api.gql(NOW, {}, as(0)));
  await setPlan("complete");
});

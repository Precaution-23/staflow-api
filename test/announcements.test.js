const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const moment = require("moment");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");

let api;
let acme;
let other;
let design;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner (HR), Kofi (leads Design), Efua (in Design) and Yaw
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;

const A = "id title status pinned audience read read_count audience_count departments { name }";
const save = (input, id, token = owner()) => api.gql(`mutation ($id: ID, $i: AnnouncementInput!) { saveAnnouncement(id: $id, input: $i) { ${A} } }`, { id, i: input }, token);
const publish = (id, token = owner()) => api.gql(`mutation ($id: ID!) { publishAnnouncement(id: $id) { ${A} } }`, { id }, token);
const feed = (token) => api.gql(`{ announcements { total unread items { id title read } } }`, {}, token);

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  other = await companyWithStaff(api, { name: "Other", staff: 1 });
  design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  const brand = ok(await api.gql(`mutation ($p: ID) { createDepartment(name: "Brand", parent_id: $p) { id } }`, { p: design.id }, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: brand.id, u: [idOf(1)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("announcements: drafts stay with HR; published ones reach everyone, emailed when asked", async () => {
  assert.match(err(await save({ title: "Hi", body: "x" }, null, as(0))), /permission/);
  assert.match(err(await save({ title: " ", body: "" })), /title/);
  const draft = ok(await save({ title: "Office closed Friday", body: "We're closed on Friday.\nSee you Monday.", category: "news", send_email: true })).saveAnnouncement;
  assert.equal(draft.status, "draft");
  assert.equal(ok(await feed(as(2))).announcements.total, 0);
  assert.match(err(await api.gql(`query ($id: ID!) { announcement(id: $id) { id } }`, { id: draft.id }, as(2))), /not found/);

  const before = outbox.length;
  const pub = ok(await publish(draft.id)).publishAnnouncement;
  assert.equal(pub.status, "published");
  assert.equal(pub.audience_count, 4);
  assert.equal(pub.read_count, 1); // the author
  const mail = await waitForEmail(acme.staff[2].user.email, "announcementPublished");
  assert.match(mail.html, /See you Monday/);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(outbox.length - before, 3); // not to the author
  assert.match(err(await publish(draft.id)), /already published/);

  const yaw = ok(await feed(as(2))).announcements;
  assert.deepEqual([yaw.total, yaw.unread, yaw.items[0].read], [1, 1, false]);
  ok(await api.gql(`mutation ($id: ID!) { markAnnouncementRead(id: $id) { id } }`, { id: draft.id }, as(2)));
  assert.equal(ok(await api.gql(`{ unreadAnnouncements }`, {}, as(2))).unreadAnnouncements, 0);
  const readers = ok(await api.gql(`query ($id: ID!) { announcementReaders(id: $id) { user { id } read_at } }`, { id: draft.id }, owner())).announcementReaders;
  assert.equal(readers.filter((r) => r.read_at).length, 2);
  assert.match(err(await api.gql(`query ($id: ID!) { announcementReaders(id: $id) { read_at } }`, { id: draft.id }, as(2))), /permission/);
  // Another company never sees it
  assert.equal(ok(await feed(other.owner.access_token)).announcements.total, 0);
});

test("announcements for departments reach their sub-departments; pinned come first", async () => {
  assert.match(err(await save({ title: "Design day", body: "x", audience: "departments", department_ids: [] })), /at least one department/);
  const d = ok(await save({ title: "Design day", body: "Bring your sketches", audience: "departments", department_ids: [design.id] })).saveAnnouncement;
  ok(await publish(d.id));
  const p = ok(await save({ title: "Pinned policy", body: "Read me", category: "policy", pinned: true })).saveAnnouncement;
  ok(await publish(p.id));

  const kofi = ok(await feed(as(0))).announcements.items.map((a) => a.title);
  const efua = ok(await feed(as(1))).announcements.items.map((a) => a.title); // in Brand, under Design
  const yaw = ok(await feed(as(2))).announcements.items.map((a) => a.title);
  assert.equal(kofi[0], "Pinned policy");
  assert.ok(efua.includes("Design day"));
  assert.ok(!yaw.includes("Design day"));
  assert.equal(ok(await save({}, d.id)).saveAnnouncement.audience_count, 2);

  ok(await api.gql(`mutation ($id: ID!) { unpublishAnnouncement(id: $id) { id } }`, { id: d.id }, owner()));
  assert.ok(!ok(await feed(as(1))).announcements.items.some((a) => a.title === "Design day"));
  assert.equal(ok(await api.gql(`{ markAllAnnouncementsRead }`.replace("{", "mutation {"), {}, as(1))).markAllAnnouncementsRead, 2);
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { deleteAnnouncement(id: $id) }`, { id: d.id }, owner())).deleteAnnouncement, true);
  const all = ok(await api.gql(`{ announcements(scope: "manage") { total } }`, {}, owner())).announcements;
  assert.equal(all.total, 2);
  assert.match(err(await api.gql(`{ announcements(scope: "manage") { total } }`, {}, as(0))), /permission/);
});

test("reports: need reports.view; attendance, pay and performance need their own permission too", async () => {
  const run = (key, token = owner(), extra = "") => api.gql(`query ($k: String!) { report(key: $k${extra}) { title columns { key label type } rows summary { label value } charts { title kind format labels series { name data } } } }`, { k: key }, token);
  assert.deepEqual(ok(await api.gql(`{ reports { key } }`, {}, as(0))).reports, []);
  assert.match(err(await run("people", as(0))), /permission/);
  const keys = ok(await api.gql(`{ reports { key } }`, {}, owner())).reports.map((r) => r.key);
  assert.deepEqual(keys, ["people", "headcount", "joiners_leavers", "time_off", "attendance", "pay", "performance", "hiring"]);

  const people = ok(await run("people")).report;
  assert.equal(people.rows.length, 4);
  assert.equal(people.rows.find((r) => r.name.startsWith(acme.staff[1].user.first_name) && r.department === "Brand").manager !== undefined, true);

  const head = ok(await run("headcount")).report;
  const line = head.charts.find((c) => c.kind === "line");
  assert.equal(line.labels.length, 12);
  assert.equal(line.series[0].data.at(-1), 4);
  // Departments as one bar each, largest first; empty charts left out
  const byDept = head.charts.find((c) => c.title.startsWith("People by department"));
  assert.equal(byDept.kind, "hbar");
  assert.deepEqual(byDept.series[0].data, [...byDept.series[0].data].sort((a, b) => b - a));
  assert.ok(head.charts.every((c) => c.series.some((s) => s.data.some(Boolean))));
  assert.ok(ok(await run("people")).report.charts.length >= 2);
  assert.equal(head.rows.find((r) => r.department === "Design").people, 1);

  const year = moment().year();
  const jl = ok(await api.gql(`query { report(key: "joiners_leavers", from: "${year}-01-01") { rows summary { label value } } }`, {}, owner())).report;
  assert.equal(jl.summary.find((s) => s.label === "Joined").value, "4");
  assert.match(err(await api.gql(`{ report(key: "people", from: "2026-13-01") { title } }`, {}, owner())), /date like/);
  assert.match(err(await api.gql(`{ report(key: "people", from: "2026-05-01", to: "2026-04-01") { title } }`, {}, owner())), /before the start/);
  assert.match(err(await run("nope")), /no such report/);

  // A department filter includes its sub-departments
  const inDesign = ok(await api.gql(`query ($d: ID) { report(key: "people", department_id: $d) { rows } }`, { d: design.id }, owner())).report;
  assert.equal(inDesign.rows.length, 2);
  ok(await run("pay"));
  ok(await run("performance"));
  ok(await run("time_off"));
});

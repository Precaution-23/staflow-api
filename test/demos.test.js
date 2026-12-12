const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, waitForEmail } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");

let api;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const fields = (res) => (res.errors?.[0]?.extensions?.fields ?? []).map((f) => f.field);
const ASK = `mutation ($n: String!, $e: String!, $c: String!, $s: String!, $p: String, $t: String, $m: String, $w: String) {
  requestDemo(name: $n, email: $e, company_name: $c, team_size: $s, phone: $p, preferred_time: $t, message: $m, website: $w) }`;

before(async () => {
  await resetDb();
  api = await startServer();
  auth.resetLimits();
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
});

after(async () => {
  await api.close();
});

test("anyone can book a demo: the team hears, the person hears back, the portal lists it", async () => {
  assert.deepEqual(fields(await api.gql(ASK, { n: " ", e: "nope", c: "", s: "lots" })), ["name", "email", "company_name", "team_size"]);

  ok(await api.gql(ASK, { n: "Abena Darko", e: "Abena@Example.com ", c: "Volta Foods", s: "51-100", p: "024 000 0000", t: "Tuesday mornings", m: "We have 3 sites." }));
  const team = await waitForEmail(process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app", "demoRequest");
  assert.equal(team.replyTo, "abena@example.com");
  assert.match(team.vars.details_html, /Tuesday mornings/);
  await waitForEmail("abena@example.com", "demoThanks");

  // A bot filling in the hidden field gets "done" and nothing is kept
  ok(await api.gql(ASK, { n: "Bot", e: "bot@example.com", c: "Spam", s: "1-20", w: "http://spam" }));

  const LIST = `query { adminDemoRequests { id name email company_name team_size status } }`;
  assert.equal((await api.gql(LIST)).errors[0].message, "Please sign in to the admin portal");
  const list = ok(await api.gql(LIST, {}, adminToken)).adminDemoRequests;
  assert.deepEqual(list.map((d) => d.company_name), ["Volta Foods"]);

  const done = ok(
    await api.gql(`mutation ($id: ID!) { adminUpdateDemoRequest(id: $id, status: "booked", note: "Thu 10am, Zoom") { status admin_note admin_name } }`, { id: list[0].id }, adminToken),
  ).adminUpdateDemoRequest;
  assert.deepEqual({ ...done }, { status: "booked", admin_note: "Thu 10am, Zoom", admin_name: "Kojo Admin" });
});

test("the form is limited per IP", async () => {
  auth.resetLimits();
  for (let i = 0; i < 5; i++) await api.gql(ASK, { n: "A", e: `a${i}@example.com`, c: "C", s: "1-20" });
  const res = await api.gql(ASK, { n: "A", e: "a9@example.com", c: "C", s: "1-20" });
  assert.match(res.errors[0].message, /Too many attempts/);
  auth.resetLimits();
});

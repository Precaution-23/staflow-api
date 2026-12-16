const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");

let api;
let acme;
let other;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const fields = (res) => (res.errors?.[0]?.extensions?.fields ?? []).map((f) => f.field);
const TEAM = process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";

// A 1×1 PNG
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const R = `id reference kind impact subject details page status requester_name mine created_at files { name type size url }`;
const SEND = `mutation ($i: SupportRequestInput!) { sendSupportRequest(input: $i) { ${R} } }`;
const LIST = `query ($e: Boolean) { supportRequests(everyone: $e) { ${R} } }`;
const ADMIN_LIST = `query { adminSupportRequests { ${R.replace(" mine", "")} company_name company_slug requester_email device admin_note } }`;
const UPDATE = `mutation ($id: ID!, $s: String, $n: String) { adminUpdateSupportRequest(id: $id, status: $s, note: $n) { id status admin_note admin_name } }`;

before(async () => {
  await resetDb();
  api = await startServer();
  auth.resetLimits();
  acme = await companyWithStaff(api, { name: "Acme", staff: 2 });
  other = await companyWithStaff(api, { name: "Other Co", staff: 0 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
});

after(async () => {
  await api.close();
});

test("anyone signed in sends a request: the team hears, they hear back, with a number and files", async () => {
  const staff = acme.staff[0];
  assert.deepEqual(fields(await api.gql(SEND, { i: { kind: "other", subject: " ", details: "" } }, staff.access_token)), ["kind", "subject", "details"]);
  assert.deepEqual(fields(await api.gql(SEND, { i: { kind: "problem", subject: "x", details: "y" } }, staff.access_token)), ["impact"]);
  assert.match(err(await api.gql(SEND, { i: { kind: "question", subject: "x", details: "y", files: [{ file_name: "a.exe", file_type: "application/x-msdownload", data: PNG }] } }, staff.access_token)), /PNG, JPG, WebP or PDF/);
  assert.match(err(await api.gql(SEND, { i: { kind: "question", subject: "x", details: "y" } })), /sign in/i);

  const sent = ok(
    await api.gql(
      SEND,
      {
        i: {
          kind: "problem",
          impact: "blocking",
          subject: "Can't download the Tier 2 file",
          details: "I click Excel and nothing happens.",
          page: "/payroll/runs/5",
          device: "Chrome on Windows",
          files: [{ file_name: "screen.png", file_type: "image/png", data: PNG }],
        },
      },
      staff.access_token,
    ),
  ).sendSupportRequest;
  assert.match(sent.reference, /^SR-\d{4}$/);
  assert.equal(sent.status, "new");
  assert.equal(sent.mine, true);
  assert.equal(sent.files.length, 1);
  assert.equal(sent.files[0].name, "screen.png");
  assert.ok(sent.files[0].url);

  const team = await waitForEmail(TEAM, "supportRequest");
  assert.equal(team.replyTo, staff.user.email);
  assert.match(team.subject, new RegExp(`\\[${sent.reference}\\] Something's not working from Acme.*: Can't download the Tier 2 file`));
  assert.match(team.vars.details_html, /I can&#39;t work|I can't work/);
  assert.match(team.vars.details_html, /payroll\/runs\/5/);
  const thanks = await waitForEmail(staff.user.email, "supportReceived");
  assert.match(thanks.subject, new RegExp(sent.reference));

  // Not a problem: no impact kept
  const idea = ok(await api.gql(SEND, { i: { kind: "feature", impact: "blocking", subject: "Dark mode for payslips", details: "Please" } }, acme.staff[1].access_token)).sendSupportRequest;
  assert.equal(idea.impact, null);
  assert.notEqual(idea.reference, sent.reference);
});

test("each person sees their own; the owner sees the company's; other companies see none", async () => {
  const mine = ok(await api.gql(LIST, {}, acme.staff[0].access_token)).supportRequests;
  assert.deepEqual(mine.map((r) => r.subject), ["Can't download the Tier 2 file"]);
  // Asking for everyone's without being allowed gives your own
  assert.equal(ok(await api.gql(LIST, { e: true }, acme.staff[0].access_token)).supportRequests.length, 1);

  const all = ok(await api.gql(LIST, { e: true }, acme.owner.access_token)).supportRequests;
  assert.deepEqual(all.map((r) => r.subject).sort(), ["Can't download the Tier 2 file", "Dark mode for payslips"]);
  assert.ok(all.every((r) => r.mine === false));
  assert.equal(ok(await api.gql(LIST, {}, acme.owner.access_token)).supportRequests.length, 0);

  assert.equal(ok(await api.gql(LIST, { e: true }, other.owner.access_token)).supportRequests.length, 0);
});

test("the team lists every company's, changes the status and the person hears; notes stay private", async () => {
  assert.match(err(await api.gql(ADMIN_LIST, {}, acme.owner.access_token)), /sign in to the admin portal/);
  ok(await api.gql(SEND, { i: { kind: "billing", subject: "Invoice question", details: "Is VAT included?" } }, other.owner.access_token));

  const list = ok(await api.gql(ADMIN_LIST, {}, adminToken)).adminSupportRequests;
  assert.deepEqual(list.map((r) => r.company_name.split(" ")[0]), ["Other", "Acme", "Acme"]);
  const tier2 = list.find((r) => r.subject === "Can't download the Tier 2 file");
  assert.equal(tier2.device, "Chrome on Windows");
  assert.equal(tier2.files.length, 1, "the team sees the files");
  assert.ok(tier2.files[0].url);

  // A note alone emails nobody
  const noted = ok(await api.gql(UPDATE, { id: tier2.id, n: "Looks like the download blocker" }, adminToken)).adminUpdateSupportRequest;
  assert.equal(noted.status, "new");
  assert.equal(noted.admin_name, "Kojo Admin");

  ok(await api.gql(UPDATE, { id: tier2.id, s: "in_progress" }, adminToken));
  const mail = await waitForEmail(acme.staff[0].user.email, "supportStatus");
  assert.match(mail.subject, /is now: In progress/);
  ok(await api.gql(UPDATE, { id: tier2.id, s: "done" }, adminToken));
  assert.match((await waitForEmail(acme.staff[0].user.email, "supportStatus")).subject, /is now: Done/);
  assert.match(err(await api.gql(UPDATE, { id: tier2.id, s: "closed" }, adminToken)), /Choose a status/);

  const seen = ok(await api.gql(LIST, {}, acme.staff[0].access_token)).supportRequests[0];
  assert.equal(seen.status, "done");
  // The company never sees the team's note
  assert.match(err(await api.gql(`query { supportRequests { admin_note } }`, {}, acme.owner.access_token)) ?? "", /Cannot query field/);
});

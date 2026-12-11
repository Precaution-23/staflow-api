const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");
const tenancy = require("../src/utils/tenancy");

let api;
let acme;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const asAdmin = (query, vars) => api.gql(query, vars, adminToken);
const C = "id name plan current_plan in_trial status free_until requested_plan active_people billed_people monthly_amount due_amount";
const R = "id company_id company_name kind from_plan to_plan status requester_name requester_email admin_name note free_until";
const ask = (plan) => api.gql(`mutation ($p: String!) { requestPlanChange(plan: $p) { requested_plan { key } } }`, { p: plan }, owner());
const pending = async () => ok(await asAdmin(`query { adminPlanRequests(pending_only: true) { ${R} } }`)).adminPlanRequests;
const ourPlan = () => tenancy.runAs({ companyId: acme.company.id }, () => models.Company.findByPk(acme.company.id));

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
});

after(async () => {
  await api.close();
});

test("admins sign in with their own accounts, which companies' sign-ins can't stand in for", async () => {
  const SIGN_IN = `mutation ($e: String!, $p: String!) { adminSignIn(email: $e, password: $p) { token admin { name } } }`;
  assert.equal(err(await api.gql(SIGN_IN, { e: "team@staflow.test", p: "wrong" })), "That email and password don't match an admin account");
  assert.equal(err(await api.gql(SIGN_IN, { e: acme.owner.user.email, p: "Correct-Horse-7" })), "That email and password don't match an admin account");
  const session = ok(await api.gql(SIGN_IN, { e: "Team@StaFlow.test ", p: "Admin-Portal-Pass-9" })).adminSignIn;
  assert.equal(session.admin.name, "Kojo Admin");
  adminToken = session.token;

  // A company owner's token isn't an admin's, and an admin's isn't a company's
  assert.equal(err(await api.gql(`query { adminCompanies { id } }`, {}, owner())), "Please sign in to the admin portal");
  assert.equal(err(await api.gql(`query { adminCompanies { id } }`)), "Please sign in to the admin portal");
  assert.equal(err(await asAdmin(`query { me { id } }`)), "Please sign in");
  assert.equal(err(await asAdmin(`query { people { total } }`)), "Please sign in");

  const list = ok(await asAdmin(`query { adminCompanies { ${C} } }`)).adminCompanies;
  const ours = list.find((c) => c.id === `${acme.company.id}`);
  assert.equal(ours.in_trial, true);
  assert.equal(ours.current_plan, "complete");
  assert.equal(ours.active_people, 2);
  assert.equal(ours.due_amount, 0, "nothing to pay during the trial");
});

test("a company's request shows in the portal; approving it moves the company and tells them", async () => {
  ok(await ask("growth"));
  ok(await ask("complete"));
  const waiting = await pending();
  assert.equal(waiting.length, 1, "asking again replaces the earlier request");
  const r = waiting[0];
  assert.equal(r.to_plan, "complete");
  assert.equal(r.from_plan, "starter");
  assert.equal(r.requester_email, acme.owner.user.email);
  assert.equal(r.company_name, (await ourPlan()).name);

  const company = ok(
    await asAdmin(
      `mutation ($c: ID!, $r: ID!) { adminApprovePlanRequest(company_id: $c, request_id: $r, free_until: "2099-03-31", note: "Welcome aboard") { ${C} } }`,
      { c: acme.company.id, r: r.id },
    ),
  ).adminApprovePlanRequest;
  assert.equal(company.plan, "complete");
  assert.equal(company.status, "active", "a plan the team sets ends the trial");
  assert.equal(company.in_trial, false);
  assert.equal(company.requested_plan, null);
  assert.equal(company.free_until, "2099-03-31");
  assert.equal(company.monthly_amount, 900);
  assert.equal(company.due_amount, 0, "free months");

  const mail = await waitForEmail(acme.owner.user.email, "planDecision");
  assert.match(mail.html, /It's done/);
  assert.match(mail.html, /Welcome aboard/);
  assert.deepEqual(await pending(), []);
  assert.equal(err(await asAdmin(`mutation ($c: ID!, $r: ID!) { adminApprovePlanRequest(company_id: $c, request_id: $r) { id } }`, { c: acme.company.id, r: r.id })), "That request was already decided");

  // The company sees its new plan
  const theirs = ok(await api.gql(`query { company { plan modules } companyPlan { plan { key } requested_plan { key } } }`, {}, owner()));
  assert.equal(theirs.company.plan, "complete");
  assert.equal(theirs.companyPlan.requested_plan, null);
});

test("declining a request keeps the plan and tells whoever asked why", async () => {
  ok(await ask("growth"));
  const [r] = await pending();
  ok(await asAdmin(`mutation ($c: ID!, $r: ID!) { adminDeclinePlanRequest(company_id: $c, request_id: $r, note: "Let's talk first") { id } }`, { c: acme.company.id, r: r.id }));
  assert.equal((await ourPlan()).plan, "complete");
  assert.equal((await ourPlan()).requested_plan, null);
  const mail = await waitForEmail(acme.owner.user.email, "planDecision");
  assert.match(mail.html, /haven't made this change/);
  assert.match(mail.html, /Let&#39;s talk first|Let's talk first/);
});

test("the team can change a plan or give a trial without a request, and each change is in the history", async () => {
  const set = ok(
    await asAdmin(`mutation ($c: ID!) { adminSetPlan(company_id: $c, plan: "starter", free_until: "", note: "Downgraded at renewal") { ${C} } }`, { c: acme.company.id }),
  ).adminSetPlan;
  assert.equal(set.plan, "starter");
  assert.equal(set.free_until, null);
  assert.equal(set.due_amount, 300, "first 20 people included");
  assert.equal(err(await asAdmin(`mutation ($c: ID!) { adminSetPlan(company_id: $c, plan: "gold") { id } }`, { c: acme.company.id })), "Choose a plan");

  const trial = ok(await asAdmin(`mutation ($c: ID!) { adminGiveTrial(company_id: $c, days: 14) { ${C} } }`, { c: acme.company.id })).adminGiveTrial;
  assert.equal(trial.in_trial, true);
  assert.equal(trial.current_plan, "complete");
  assert.equal(trial.plan, "starter");

  const { history } = ok(await asAdmin(`query ($id: ID!) { adminCompany(id: $id) { company { id } history { ${R} } } }`, { id: acme.company.id })).adminCompany;
  assert.deepEqual(
    history.map((h) => [h.kind, h.status, h.to_plan]),
    [
      ["change", "approved", "starter"],
      ["change", "approved", "starter"],
      ["request", "declined", "growth"],
      ["change", "approved", "complete"],
      ["request", "approved", "complete"],
      ["request", "replaced", "growth"],
    ],
  );
  assert.equal(history[1].note, "Downgraded at renewal");
  assert.equal(history[1].admin_name, "Kojo Admin");
});

test("a disabled admin is signed out straight away", async () => {
  await models.PlatformAdmin.update({ disabled_at: new Date() }, { where: { email: "team@staflow.test" } });
  assert.equal(err(await asAdmin(`query { adminMe { id } }`)), "Please sign in to the admin portal");
});

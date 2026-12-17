const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, unique, startServer, waitForEmail, SIGN_UP, emailToken, companyWithStaff } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");
const { addressCandidates } = require("../src/helpers/companies");
const { companyUrl, adminUrl } = require("../src/helpers/email");

let api;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const TEAM = process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";

const SESSION = "access_token refresh_token user { id email } company { id name slug }";
const WHERE = `query ($t: String!) { signUpAddress(token: $t) { company_name address suggestions } }`;
const FINISH = `mutation ($t: String!, $a: String) { finishSignUp(token: $t, address: $a) { ${SESSION} } }`;
const HAND_OFF = `mutation ($r: String!, $to: String) { handOffSession(refresh_token: $r, to: $to) }`;
const REDEEM = `mutation ($c: String!) { redeemHandOff(code: $c) { ${SESSION} } }`;
const ASK = `mutation ($a: String!, $r: String) { requestAddressChange(address: $a, reason: $r) { slug requested_slug slug_requested_at } }`;
const CHECK = `query ($a: String!) { addressCheck(address: $a) { address available problem } }`;
const FIND = `query ($s: String!) { publicCompany(slug: $s) { name slug } }`;
const ADMIN_COMPANY = `query ($id: ID!) { adminCompany(id: $id) { company { slug requested_slug slug_request_reason slug_requested_by } } }`;
const SET = `mutation ($id: ID!, $a: String!, $n: String) { adminSetCompanyAddress(company_id: $id, address: $a, note: $n) { slug requested_slug } }`;
const DECLINE = `mutation ($id: ID!, $n: String) { adminDeclineAddressChange(company_id: $id, note: $n) { slug requested_slug } }`;

// Fills in the sign-up form; returns the finish link's token
async function startSignUp(name) {
  const email = `owner-${unique()}@example.com`;
  ok(await api.gql(SIGN_UP, { c: name, f: "Ama", l: "Owusu", e: email, p: "Correct-Horse-7" }));
  return { email, token: await emailToken(email, "finishSignUp") };
}

before(async () => {
  await resetDb();
  api = await startServer();
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
});

test("an address comes from the name: the first word, then two, then all of it, filler left out", () => {
  assert.deepEqual(addressCandidates("Edfields Attorneys"), ["edfields", "edfields-attorneys"]);
  assert.deepEqual(addressCandidates("The Kente Group Ltd."), ["kente"]);
  assert.deepEqual(addressCandidates("Messrs Kofi & Sons Limited"), ["kofi", "kofi-sons"]);
  assert.deepEqual(addressCandidates("Ship It Squad"), ["ship", "ship-it", "ship-it-squad"]);
  assert.deepEqual(addressCandidates("Àdìnkrà Studio"), ["adinkra", "adinkra-studio"]);
  // StaFlow's own names are never a company's
  assert.deepEqual(addressCandidates("Admin Partners"), ["admin-partners"]);
});

test("sign-up takes the first free address, and never adds a number: when they're all taken the company picks one", async () => {
  const first = await startSignUp("Kente Labs");
  assert.deepEqual(ok(await api.gql(WHERE, { t: first.token })).signUpAddress, { company_name: "Kente Labs", address: "kente", suggestions: [] });
  assert.equal(ok(await api.gql(FINISH, { t: first.token })).finishSignUp.company.slug, "kente");

  const second = await startSignUp("Kente Labs");
  assert.equal(ok(await api.gql(FINISH, { t: second.token })).finishSignUp.company.slug, "kente-labs");

  const third = await startSignUp("Kente Labs");
  const where = ok(await api.gql(WHERE, { t: third.token })).signUpAddress;
  assert.equal(where.address, null);
  assert.ok(where.suggestions.length >= 2);
  assert.ok(where.suggestions.includes("kentelabs"));
  for (const s of where.suggestions) assert.doesNotMatch(s, /\d/);

  // Without a pick, or with a taken one, the link still works afterwards
  assert.match(err(await api.gql(FINISH, { t: third.token })), /Choose an address/);
  assert.match(err(await api.gql(FINISH, { t: third.token, a: "kente" })), /Another company has that address/);
  assert.match(err(await api.gql(FINISH, { t: third.token, a: "Admin" })), /reserved/);
  assert.match(err(await api.gql(FINISH, { t: third.token, a: "no--way" })), /single hyphens/);
  const done = ok(await api.gql(FINISH, { t: third.token, a: " KenteLabs.staflow.app " })).finishSignUp;
  assert.equal(done.company.slug, "kentelabs");
  assert.equal(ok(await api.gql(WHERE, { t: third.token })).signUpAddress, null);

  // The welcome email points at the company's own address
  const welcome = await waitForEmail(third.email, "welcome");
  assert.equal(welcome.vars.signin_url, companyUrl("kentelabs"));
  assert.ok(welcome.html.includes(companyUrl("kentelabs")));
});

test("a sign-in moves to the company's address with a one-time code", async () => {
  const acme = await companyWithStaff(api, { name: "Handoff", staff: 1 });
  const staff = acme.staff[0];
  const other = await companyWithStaff(api, { name: "Elsewhere", staff: 0 });

  // Only with your own session's refresh token
  assert.match(err(await api.gql(HAND_OFF, { r: other.owner.refresh_token }, staff.access_token)), /sign in again/);
  const url = ok(await api.gql(HAND_OFF, { r: staff.refresh_token, to: "/time-off?x=1" }, staff.access_token)).handOffSession;
  const prefix = companyUrl(acme.company.slug, "/handoff?to=%2Ftime-off%3Fx%3D1#");
  assert.ok(url.startsWith(prefix), url);
  // The session it came from has ended
  assert.match(err(await api.gql(`mutation ($t: String!) { refreshSession(refresh_token: $t) { access_token } }`, { t: staff.refresh_token })), /sign in again/);

  const code = url.slice(prefix.length);
  const session = ok(await api.gql(REDEEM, { c: code })).redeemHandOff;
  assert.equal(session.user.id, staff.user.id);
  assert.equal(session.company.slug, acme.company.slug);
  assert.equal(ok(await api.gql(`{ me { id } }`, {}, session.access_token)).me.id, staff.user.id);
  // Once only
  assert.match(err(await api.gql(REDEEM, { c: code })), /expired/);
  assert.match(err(await api.gql(REDEEM, { c: "made-up" })), /expired/);
  // Pages elsewhere aren't a place to go
  const again = ok(await api.gql(HAND_OFF, { r: session.refresh_token, to: "//evil.example" }, session.access_token)).handOffSession;
  assert.ok(again.startsWith(companyUrl(acme.company.slug, "/handoff#")), again);
});

test("companies ask for a new address; the team changes it, and the old one forwards and stays theirs", async () => {
  const a = await companyWithStaff(api, { name: "Oldname", staff: 1 });
  const b = await companyWithStaff(api, { name: "Neighbour", staff: 0 });
  const owner = a.owner.access_token;
  const old = a.company.slug;

  // Nobody changes it directly any more
  assert.ok((await api.gql(`mutation { updateCompany(input: { slug: "mine" }) { id } }`, {}, owner)).errors);
  assert.match(err(await api.gql(ASK, { a: "freshname" }, a.staff[0].access_token)), /permission/);
  assert.match(err(await api.gql(ASK, { a: b.company.slug }, owner)), /Another company/);
  assert.match(err(await api.gql(ASK, { a: old }, owner)), /already your address/);
  assert.deepEqual(ok(await api.gql(CHECK, { a: "Support" })).addressCheck, { address: "support", available: false, problem: "That one is reserved. Try another." });
  assert.equal(ok(await api.gql(CHECK, { a: "freshname" })).addressCheck.available, true);

  const asked = ok(await api.gql(ASK, { a: "FreshName", r: "We rebranded" }, owner)).requestAddressChange;
  assert.equal(asked.slug, old);
  assert.equal(asked.requested_slug, "freshname");
  assert.ok(asked.slug_requested_at);
  const told = await waitForEmail(TEAM, "addressRequest");
  assert.match(told.subject, /asked to move to freshname\./);
  assert.equal(told.vars.button.url, adminUrl(`/companies/${a.company.id}`));
  assert.match(told.html, /We rebranded/);

  const seen = ok(await api.gql(ADMIN_COMPANY, { id: a.company.id }, adminToken)).adminCompany.company;
  assert.equal(seen.requested_slug, "freshname");
  assert.equal(seen.slug_request_reason, "We rebranded");
  assert.match(seen.slug_requested_by, /Ama Owusu/);

  // Only admins decide
  assert.ok((await api.gql(SET, { id: a.company.id, a: "freshname" }, owner)).errors);
  assert.match(err(await api.gql(SET, { id: a.company.id, a: b.company.slug }, adminToken)), /Another company/);
  const set = ok(await api.gql(SET, { id: a.company.id, a: "freshname", n: "Done!" }, adminToken)).adminSetCompanyAddress;
  assert.deepEqual(set, { slug: "freshname", requested_slug: null });
  const changed = await waitForEmail(a.owner.user.email, "addressChanged");
  assert.match(changed.subject, /is now at freshname\./);
  assert.equal(changed.vars.button.url, companyUrl("freshname"));

  // The old address finds the company at its new one
  assert.equal(ok(await api.gql(FIND, { s: old })).publicCompany.slug, "freshname");
  // ...and is never another company's
  assert.equal(ok(await api.gql(CHECK, { a: old }, b.owner.access_token)).addressCheck.available, false);
  assert.match(err(await api.gql(ASK, { a: old }, b.owner.access_token)), /Another company/);
  // The company itself may have it back (and the team may give it back)
  assert.equal(ok(await api.gql(CHECK, { a: old }, owner)).addressCheck.available, true);
  const forCompany = `query ($a: String!, $c: ID) { addressCheck(address: $a, company_id: $c) { available } }`;
  assert.equal(ok(await api.gql(forCompany, { a: old, c: a.company.id }, adminToken)).addressCheck.available, true);
  assert.equal(ok(await api.gql(forCompany, { a: old, c: a.company.id }, b.owner.access_token)).addressCheck.available, false);

  // A request can be withdrawn, or declined
  ok(await api.gql(ASK, { a: "anothername" }, owner));
  assert.equal(ok(await api.gql(`mutation { cancelAddressChange { requested_slug } }`, {}, owner)).cancelAddressChange.requested_slug, null);
  ok(await api.gql(ASK, { a: "anothername" }, owner));
  assert.deepEqual(ok(await api.gql(DECLINE, { id: a.company.id, n: "Let's talk" }, adminToken)).adminDeclineAddressChange, { slug: "freshname", requested_slug: null });
  const declined = await waitForEmail(a.owner.user.email, "addressDeclined");
  assert.match(declined.html, /Let&#39;s talk|Let's talk/);
  assert.match(err(await api.gql(DECLINE, { id: a.company.id }, adminToken)), /no address request/);
});

test("a company's emails link to its own address; the team's link to the admin portal", async () => {
  const acme = await companyWithStaff(api, { name: "Links", staff: 0 });
  const email = `kofi-${unique()}@example.com`;
  ok(await api.gql(`mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id } }`, { i: [{ email, first_name: "Kofi", last_name: "Mensah" }] }, acme.owner.access_token));
  const invite = await waitForEmail(email, "invite");
  assert.ok(invite.vars.button.url.startsWith(companyUrl(acme.company.slug, "/invite/")), invite.vars.button.url);
  assert.equal(invite.vars.signin_url, companyUrl(acme.company.slug));
  assert.ok(!invite.html.includes('href="http://localhost:5180/'));

  // Job openings are shared from the company's address
  const job = ok(
    await api.gql(
      `mutation { createJobVacancy(title: "Designer", description: "Design things", employment_type: "full_time", publish: true) { slug share_url } }`,
      {},
      acme.owner.access_token,
    ),
  ).createJobVacancy;
  assert.equal(job.share_url, companyUrl(acme.company.slug, `/careers/${job.slug}`));
});

test("the API answers pages on company addresses and the admin portal, not other sites", async () => {
  const site = new URL(process.env.WEB_URL || "http://localhost:5180");
  const allowed = async (origin) => {
    const res = await fetch(`${api.url}/graphql`, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
    return res.headers.get("access-control-allow-origin");
  };
  for (const origin of [`${site.protocol}//kente.${site.host}`, `${site.protocol}//admin.${site.host}`]) {
    assert.equal(await allowed(origin), origin);
  }
  for (const origin of ["https://evil.example", `${site.protocol}//a.b.${site.host}`, `${site.protocol}//${site.host}.evil.example`]) {
    assert.equal(await allowed(origin), null, origin);
  }
});

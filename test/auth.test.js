const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, unique, startServer, waitForEmail } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");

let api;

const SESSION = "access_token refresh_token user { id email role status first_name email_verified } company { id name slug brand_color brand_color_dark }";
const SIGN_UP = `mutation ($c: String!, $f: String!, $l: String!, $e: String!, $p: String!, $color: String) {
  signUp(company_name: $c, first_name: $f, last_name: $l, email: $e, password: $p, brand_color: $color) { ${SESSION} }
}`;
const SIGN_IN = `mutation ($e: String!, $p: String!) { signIn(email: $e, password: $p) { ${SESSION} } }`;
const REFRESH = `mutation ($t: String!) { refreshSession(refresh_token: $t) { ${SESSION} } }`;
const ME = `{ me { id email full_name } company { name } }`;

// Pulls the token out of the last email of this kind to this address
const linkToken = async (to, key) => {
  const mail = await waitForEmail(to, key);
  return mail.vars.button.url.split(/token=|invite\//).pop();
};

async function signUp(overrides = {}) {
  const email = `owner-${unique()}@example.com`;
  const res = await api.gql(SIGN_UP, { c: "Acme Ghana Ltd", f: "Ama", l: "Owusu", e: email, p: "correct horse", ...overrides });
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return { ...res.data.signUp, email };
}

before(async () => {
  await resetDb();
  api = await startServer();
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("sign-up makes the company and owner, picks a free slug and sends a confirmation", async () => {
  const one = await signUp();
  assert.equal(one.user.role, "owner");
  assert.equal(one.company.slug, "acme-ghana-ltd");
  assert.equal(one.user.email_verified, false);
  const two = await signUp();
  assert.equal(two.company.slug, "acme-ghana-ltd-2");

  const me = await api.gql(ME, {}, one.access_token);
  assert.equal(me.data.me.email, one.email);
  assert.equal(me.data.company.name, "Acme Ghana Ltd");

  const token = await linkToken(one.email, "verifyEmail");
  const verified = await api.gql(`mutation ($t: String!) { verifyEmail(token: $t) }`, { t: token });
  assert.equal(verified.data.verifyEmail, true);
  const after = await api.gql(`{ me { email_verified } }`, {}, one.access_token);
  assert.equal(after.data.me.email_verified, true);
});

test("a too-light brand colour is darkened so white text stays readable", async () => {
  const s = await signUp({ color: "#FFE066" });
  assert.equal(s.company.brand_color, "#8f7200");
  const preview = await api.gql(`{ brandColors(color: "#FFE066") { color dark adjusted } }`);
  assert.deepEqual(preview.data.brandColors, { color: "#8f7200", dark: "#b38e00", adjusted: true });
  const kept = await signUp({ color: "#0F766E" });
  assert.equal(kept.company.brand_color, "#0f766e");
});

test("sign-up checks its fields", async () => {
  const existing = await signUp();
  const res = await api.gql(SIGN_UP, { c: "", f: "A", l: "B", e: existing.email.toUpperCase(), p: "short" });
  assert.deepEqual(res.errors[0].extensions.fields.map((f) => f.field), ["company_name"]);
  const dup = await api.gql(SIGN_UP, { c: "X", f: "A", l: "B", e: existing.email.toUpperCase(), p: "short" });
  assert.deepEqual(dup.errors[0].extensions.fields.map((f) => f.field), ["password"]);
  const taken = await api.gql(SIGN_UP, { c: "X", f: "A", l: "B", e: ` ${existing.email.toUpperCase()} `, p: "long enough pass" });
  assert.match(taken.errors[0].message, /already a StaFlow account/);
});

test("sign-in works, refuses wrong passwords alike, and slows down guessing", async () => {
  const s = await signUp();
  const ok = await api.gql(SIGN_IN, { e: s.email.toUpperCase(), p: "correct horse" });
  assert.equal(ok.data.signIn.user.email, s.email);

  const wrongPass = await api.gql(SIGN_IN, { e: s.email, p: "nope nope" });
  const noUser = await api.gql(SIGN_IN, { e: `ghost-${unique()}@example.com`, p: "nope nope" });
  assert.equal(wrongPass.errors[0].message, noUser.errors[0].message);

  for (let i = 0; i < 9; i += 1) await api.gql(SIGN_IN, { e: s.email, p: "guess" });
  const blocked = await api.gql(SIGN_IN, { e: s.email, p: "correct horse" });
  assert.match(blocked.errors[0].message, /Too many attempts/);
});

test("refresh tokens work once; reusing one ends that sign-in", async () => {
  const s = await signUp();
  const first = await api.gql(REFRESH, { t: s.refresh_token });
  const next = first.data.refreshSession.refresh_token;
  assert.ok(next && next !== s.refresh_token);

  // Someone replays the old token: everything from this sign-in ends
  const replay = await api.gql(REFRESH, { t: s.refresh_token });
  assert.match(replay.errors[0].message, /sign in again/);
  const stolen = await api.gql(REFRESH, { t: next });
  assert.match(stolen.errors[0].message, /sign in again/);

  const other = await api.gql(SIGN_IN, { e: s.email, p: "correct horse" });
  const out = await api.gql(`mutation ($t: String!) { signOut(refresh_token: $t) }`, { t: other.data.signIn.refresh_token });
  assert.equal(out.data.signOut, true);
  const gone = await api.gql(REFRESH, { t: other.data.signIn.refresh_token });
  assert.match(gone.errors[0].message, /sign in again/);
  assert.match((await api.gql(REFRESH, { t: "made-up" })).errors[0].message, /sign in again/);
});

const INVITE = `mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id email status role } }`;
const ACCEPT = `mutation ($t: String!, $p: String!) { acceptInvite(token: $t, password: $p) { ${SESSION} } }`;

test("HR invites people; they join with the link, in the company's colours", async () => {
  const s = await signUp({ color: "#BE123C" });
  const email = `kofi-${unique()}@example.com`;
  const res = await api.gql(INVITE, { i: [{ email, first_name: "Kofi", last_name: "Mensah" }] }, s.access_token);
  assert.equal(res.data.inviteUsers[0].status, "invited");

  const mail = outbox.at(-1);
  assert.equal(mail.from.name, "Acme Ghana Ltd HR");
  assert.match(mail.subject, /Ama Owusu invited you to Acme Ghana Ltd/);
  assert.match(mail.html, /background:#be123c/);
  const token = await linkToken(email, "invite");

  const invitation = await api.gql(`query ($t: String!) { invitation(token: $t) { email expired inviter_name company { name brand_color } } }`, { t: token });
  assert.deepEqual(invitation.data.invitation, {
    email,
    expired: false,
    inviter_name: "Ama Owusu",
    company: { name: "Acme Ghana Ltd", brand_color: "#be123c" },
  });

  const joined = await api.gql(ACCEPT, { t: token, p: "kofi's password" });
  assert.equal(joined.data.acceptInvite.user.status, "active");
  assert.equal(joined.data.acceptInvite.company.id, s.company.id);
  const again = await api.gql(ACCEPT, { t: token, p: "kofi's password" });
  assert.match(again.errors[0].message, /expired or was already used/);

  // An employee can't invite
  const nope = await api.gql(INVITE, { i: [{ email: `x-${unique()}@example.com`, first_name: "X", last_name: "Y" }] }, joined.data.acceptInvite.access_token);
  assert.match(nope.errors[0].message, /Only HR/);
});

test("invites are checked one by one, and resending replaces the link", async () => {
  const s = await signUp();
  const dup = `dup-${unique()}@example.com`;
  const bad = await api.gql(
    INVITE,
    { i: [{ email: dup, first_name: "A", last_name: "B" }, { email: dup.toUpperCase(), first_name: "", last_name: "B" }, { email: s.email, first_name: "C", last_name: "D", role: "owner" }] },
    s.access_token,
  );
  assert.deepEqual(
    bad.errors[0].extensions.fields.map((f) => f.field),
    ["invites.1.email", "invites.1.first_name", "invites.2.email", "invites.2.role"],
  );

  const ok = await api.gql(INVITE, { i: [{ email: dup, first_name: "A", last_name: "B", role: "hr_admin" }] }, s.access_token);
  const id = ok.data.inviteUsers[0].id;
  const oldToken = await linkToken(dup, "invite");
  await api.gql(`mutation ($id: ID!) { resendInvite(user_id: $id) { id } }`, { id }, s.access_token);
  const newToken = await linkToken(dup, "invite");
  assert.notEqual(oldToken, newToken);
  assert.match((await api.gql(ACCEPT, { t: oldToken, p: "a fine password" })).errors[0].message, /expired/);
  const joined = await api.gql(ACCEPT, { t: newToken, p: "a fine password" });
  assert.equal(joined.data.acceptInvite.user.role, "hr_admin");
});

test("forgot password: no hint who has an account; the link resets and signs out elsewhere", async () => {
  const s = await signUp();
  const FORGOT = `mutation ($e: String!) { forgotPassword(email: $e) }`;
  assert.equal((await api.gql(FORGOT, { e: `ghost-${unique()}@example.com` })).data.forgotPassword, true);
  assert.equal((await api.gql(FORGOT, { e: s.email })).data.forgotPassword, true);
  const token = await linkToken(s.email, "resetPassword");

  const RESET = `mutation ($t: String!, $p: String!) { resetPassword(token: $t, password: $p) { access_token } }`;
  assert.ok((await api.gql(RESET, { t: token, p: "a brand new one" })).data.resetPassword.access_token);
  assert.match((await api.gql(RESET, { t: token, p: "and another" })).errors[0].message, /expired or was already used/);
  assert.match((await api.gql(REFRESH, { t: s.refresh_token })).errors[0].message, /sign in again/);
  assert.ok((await api.gql(SIGN_IN, { e: s.email, p: "a brand new one" })).data.signIn);
  assert.equal(outbox.at(-1).key, "passwordChanged");
});

test("turning an account off signs them out and blocks sign-in; owners are protected", async () => {
  const s = await signUp();
  const email = `ama-${unique()}@example.com`;
  const inv = await api.gql(INVITE, { i: [{ email, first_name: "Ama", last_name: "Boateng" }] }, s.access_token);
  const joined = await api.gql(ACCEPT, { t: await linkToken(email, "invite"), p: "ama's password" });
  const staff = joined.data.acceptInvite;

  const SET = `mutation ($id: ID!, $s: String!) { setUserStatus(user_id: $id, status: $s) { status } }`;
  await api.gql(SET, { id: inv.data.inviteUsers[0].id, s: "disabled" }, s.access_token);
  assert.match((await api.gql(ME, {}, staff.access_token)).errors[0].message, /Please sign in/);
  assert.match((await api.gql(REFRESH, { t: staff.refresh_token })).errors[0].message, /sign in again/);
  assert.match((await api.gql(SIGN_IN, { e: email, p: "ama's password" })).errors[0].message, /turned off/);

  const self = await api.gql(SET, { id: s.user.id, s: "disabled" }, s.access_token);
  assert.match(self.errors[0].message, /your own account/);
});

test("ownership can be handed over", async () => {
  const s = await signUp();
  const email = `next-${unique()}@example.com`;
  const inv = await api.gql(INVITE, { i: [{ email, first_name: "Next", last_name: "Owner" }] }, s.access_token);
  await api.gql(ACCEPT, { t: await linkToken(email, "invite"), p: "next owner pass" });
  const res = await api.gql(`mutation ($id: ID!) { transferOwnership(user_id: $id) { role } }`, { id: inv.data.inviteUsers[0].id }, s.access_token);
  assert.equal(res.data.transferOwnership.role, "owner");
  const me = await api.gql(`{ me { role } }`, {}, s.access_token);
  assert.equal(me.data.me.role, "hr_admin");
});

test("a company's sign-in page shows its branding by slug", async () => {
  const s = await signUp({ c: "Bolt Logistics", color: "#2563EB" });
  const res = await api.gql(`{ publicCompany(slug: "${s.company.slug}") { name brand_color login_background } }`);
  assert.deepEqual(res.data.publicCompany, { name: "Bolt Logistics", brand_color: "#2563eb", login_background: "waves" });
  assert.equal((await api.gql(`{ publicCompany(slug: "nobody-here") { name } }`)).data.publicCompany, null);
});

test("tokens are stored only as hashes", async () => {
  const s = await signUp();
  const rows = await tenancy.runAs({ companyId: s.company.id }, () => models.AuthToken.findAll());
  assert.ok(rows.length >= 2);
  assert.ok(rows.every((r) => r.token_hash !== s.refresh_token && /^[0-9a-f]{64}$/.test(r.token_hash)));
});

test("errors come back as 200 with the messages in the body; broken queries stay 400", async () => {
  const post = (query) =>
    fetch(`${api.url}/graphql`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });

  const failed = await post('mutation { signUp(company_name: "", first_name: "", last_name: "", email: "x", password: "") { access_token } }');
  assert.equal(failed.status, 200);
  const body = await failed.json();
  assert.equal(body.data, null);
  assert.ok(body.errors[0].extensions.fields.some((f) => f.field === "company_name"));

  const broken = await post("{ noSuchField }");
  assert.equal(broken.status, 400);
});

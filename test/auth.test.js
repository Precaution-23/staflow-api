const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, unique, startServer, waitForEmail, SIGN_UP, emailToken, signUpCompany } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox, companyUrl } = require("../src/helpers/email");

let api;

const SESSION = "access_token refresh_token user { id email is_owner roles { key } status first_name email_verified } company { id name slug brand_color brand_color_dark }";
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
  const session = await signUpCompany(api, { c: "Acme Ghana Ltd", f: "Ama", l: "Owusu", e: email, p: "Correct-Horse-7", ...overrides }, SESSION);
  return { ...session, email };
}
const FINISH = `mutation ($t: String!) { finishSignUp(token: $t) { ${SESSION} } }`;
const { PendingSignup } = models;

before(async () => {
  await resetDb();
  api = await startServer();
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("sign-up emails a link; the link makes the company and owner, with a free address and the email confirmed", async () => {
  const email = `owner-${unique()}@example.com`;
  const asked = await api.gql(SIGN_UP, { c: "Acme Ghana Ltd", f: "Ama", l: "Owusu", e: email, p: "Correct-Horse-7" });
  assert.equal(asked.data.signUp, true);
  const mail = await waitForEmail(email, "finishSignUp");
  assert.match(mail.subject, /Finish creating Acme Ghana Ltd/);
  assert.equal(mail.from.name, "StaFlow");
  assert.doesNotMatch(mail.html, /Correct-Horse-7/);
  // Nothing exists until the link is clicked
  assert.equal(await auth.findAccount(email), null);

  const one = (await api.gql(FINISH, { t: await emailToken(email, "finishSignUp") })).data.finishSignUp;
  assert.equal(one.user.is_owner, true);
  assert.deepEqual(one.user.roles, []);
  assert.equal(one.user.email_verified, true);
  // The first word of the name; then the first two (test/addresses.test.js)
  assert.equal(one.company.slug, "acme");
  const two = await signUp();
  assert.equal(two.company.slug, "acme-ghana");

  const me = await api.gql(ME, {}, one.access_token);
  assert.equal(me.data.me.email, email);
  assert.equal(me.data.company.name, "Acme Ghana Ltd");
  const signedIn = await api.gql(SIGN_IN, { e: email, p: "Correct-Horse-7" });
  assert.equal(signedIn.data.signIn.user.email, email);
});

test("sign-up answers the same for an email that has an account, and tells that inbox instead", async () => {
  const existing = await signUp();
  const fresh = `fresh-${unique()}@example.com`;
  const forNew = await api.gql(SIGN_UP, { c: "Other Co", f: "Efua", l: "Asante", e: fresh, p: "Long-Enough-26" });
  const forTaken = await api.gql(SIGN_UP, { c: "Other Co", f: "Efua", l: "Asante", e: ` ${existing.email.toUpperCase()} `, p: "Long-Enough-26" });
  assert.deepEqual(forTaken, forNew);

  const told = await waitForEmail(existing.email, "accountExists");
  assert.match(told.subject, /already have a StaFlow account/);
  assert.equal(told.vars.button.url, companyUrl(existing.company, `/login?email=${encodeURIComponent(existing.email)}`));
  assert.match(told.vars.reset_url, /forgot-password/);
  assert.equal(await PendingSignup.count({ where: { email: existing.email, used_at: null } }), 0);

  // Someone invited who hasn't joined is pointed to their invitation
  const invitedEmail = `invited-${unique()}@example.com`;
  await api.gql(`mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id } }`, { i: [{ email: invitedEmail, first_name: "Yaw", last_name: "Darko" }] }, existing.access_token);
  const forInvited = await api.gql(SIGN_UP, { c: "Other Co", f: "Yaw", l: "Darko", e: invitedEmail, p: "Long-Enough-26" });
  assert.deepEqual(forInvited, forNew);
  await waitForEmail(invitedEmail, "accountInvited");
});

test("a sign-up link works once, only the newest works, and expired ones don't", async () => {
  const email = `owner-${unique()}@example.com`;
  const vars = { c: "Linky", f: "Ama", l: "Owusu", e: email, p: "Correct-Horse-7" };
  await api.gql(SIGN_UP, vars);
  const first = await emailToken(email, "finishSignUp");
  await new Promise((r) => setTimeout(r, 5));
  await api.gql(SIGN_UP, vars);
  const second = await waitForEmail(email, "finishSignUp").then(async () => {
    for (let i = 0; i < 50; i += 1) {
      const t = await emailToken(email, "finishSignUp");
      if (t !== first) return t;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("no second link");
  });
  assert.match((await api.gql(FINISH, { t: first })).errors[0].message, /expired or was already used/);
  assert.ok((await api.gql(FINISH, { t: second })).data.finishSignUp.access_token);
  assert.match((await api.gql(FINISH, { t: second })).errors[0].message, /expired or was already used/);
  assert.match((await api.gql(FINISH, { t: "made-up" })).errors[0].message, /expired or was already used/);

  const late = `late-${unique()}@example.com`;
  await api.gql(SIGN_UP, { ...vars, e: late });
  const lateToken = await emailToken(late, "finishSignUp");
  await PendingSignup.update({ expires_at: new Date(Date.now() - 1000) }, { where: { email: late } });
  assert.match((await api.gql(FINISH, { t: lateToken })).errors[0].message, /expired/);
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
  const res = await api.gql(SIGN_UP, { c: "", f: "A", l: "B", e: `x-${unique()}@example.com`, p: "short" });
  assert.deepEqual(res.errors[0].extensions.fields.map((f) => f.field), ["company_name"]);
  const weak = await api.gql(SIGN_UP, { c: "X", f: "A", l: "B", e: `x-${unique()}@example.com`, p: "short" });
  assert.deepEqual(weak.errors[0].extensions.fields.map((f) => f.field), ["password"]);
  const badEmail = await api.gql(SIGN_UP, { c: "X", f: "A", l: "B", e: "not-an-email", p: "Long-Enough-26" });
  assert.deepEqual(badEmail.errors[0].extensions.fields.map((f) => f.field), ["email"]);
});

test("sign-in works, refuses wrong passwords alike, and slows down guessing", async () => {
  const s = await signUp();
  const ok = await api.gql(SIGN_IN, { e: s.email.toUpperCase(), p: "Correct-Horse-7" });
  assert.equal(ok.data.signIn.user.email, s.email);

  const wrongPass = await api.gql(SIGN_IN, { e: s.email, p: "nope nope" });
  const noUser = await api.gql(SIGN_IN, { e: `ghost-${unique()}@example.com`, p: "nope nope" });
  assert.equal(wrongPass.errors[0].message, noUser.errors[0].message);
  assert.match(noUser.errors[0].message, /^Incorrect email or password/);

  // Someone invited who hasn't joined yet looks the same as no account
  const invitedEmail = `invited-${unique()}@example.com`;
  await api.gql(INVITE, { i: [{ email: invitedEmail, first_name: "Yaw", last_name: "Darko" }] }, s.access_token);
  const invited = await api.gql(SIGN_IN, { e: invitedEmail, p: "nope nope" });
  assert.equal(invited.errors[0].message, noUser.errors[0].message);

  for (let i = 0; i < 9; i += 1) await api.gql(SIGN_IN, { e: s.email, p: "guess" });
  const blocked = await api.gql(SIGN_IN, { e: s.email, p: "Correct-Horse-7" });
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

  const other = await api.gql(SIGN_IN, { e: s.email, p: "Correct-Horse-7" });
  const out = await api.gql(`mutation ($t: String!) { signOut(refresh_token: $t) }`, { t: other.data.signIn.refresh_token });
  assert.equal(out.data.signOut, true);
  const gone = await api.gql(REFRESH, { t: other.data.signIn.refresh_token });
  assert.match(gone.errors[0].message, /sign in again/);
  assert.match((await api.gql(REFRESH, { t: "made-up" })).errors[0].message, /sign in again/);
});

const INVITE = `mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id email status roles { key } } }`;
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

  const joined = await api.gql(ACCEPT, { t: token, p: "Green-Lamp-31" });
  assert.equal(joined.data.acceptInvite.user.status, "active");
  assert.equal(joined.data.acceptInvite.company.id, s.company.id);
  const again = await api.gql(ACCEPT, { t: token, p: "Green-Lamp-31" });
  assert.match(again.errors[0].message, /expired or was already used/);

  // An employee can't invite
  const nope = await api.gql(INVITE, { i: [{ email: `x-${unique()}@example.com`, first_name: "X", last_name: "Y" }] }, joined.data.acceptInvite.access_token);
  assert.match(nope.errors[0].message, /permission to invite people/);
});

test("invites are checked one by one, and resending replaces the link", async () => {
  const s = await signUp();
  const dup = `dup-${unique()}@example.com`;
  const bad = await api.gql(
    INVITE,
    { i: [{ email: dup, first_name: "A", last_name: "B" }, { email: dup.toUpperCase(), first_name: "", last_name: "B" }, { email: s.email, first_name: "C", last_name: "D", role_ids: ["999999"] }] },
    s.access_token,
  );
  assert.deepEqual(
    bad.errors[0].extensions.fields.map((f) => f.field),
    ["invites.1.email", "invites.1.first_name", "invites.2.email", "invites.2.role_ids"],
  );

  const hrAdmin = (await api.gql(`{ roles { id key } }`, {}, s.access_token)).data.roles.find((r) => r.key === "hr_admin");
  const ok = await api.gql(INVITE, { i: [{ email: dup, first_name: "A", last_name: "B", role_ids: [hrAdmin.id] }] }, s.access_token);
  const id = ok.data.inviteUsers[0].id;
  const oldToken = await linkToken(dup, "invite");
  await api.gql(`mutation ($id: ID!) { resendInvite(user_id: $id) { id } }`, { id }, s.access_token);
  const newToken = await linkToken(dup, "invite");
  assert.notEqual(oldToken, newToken);
  assert.match((await api.gql(ACCEPT, { t: oldToken, p: "Fine-Weather-8" })).errors[0].message, /expired/);
  const joined = await api.gql(ACCEPT, { t: newToken, p: "Fine-Weather-8" });
  assert.deepEqual(joined.data.acceptInvite.user.roles, [{ key: "hr_admin" }]);
});

test("forgot password: no hint who has an account; the link resets and signs out elsewhere", async () => {
  const s = await signUp();
  const FORGOT = `mutation ($e: String!) { forgotPassword(email: $e) }`;
  assert.equal((await api.gql(FORGOT, { e: `ghost-${unique()}@example.com` })).data.forgotPassword, true);
  assert.equal((await api.gql(FORGOT, { e: s.email })).data.forgotPassword, true);
  const token = await linkToken(s.email, "resetPassword");

  const RESET = `mutation ($t: String!, $p: String!) { resetPassword(token: $t, password: $p) { access_token } }`;
  assert.ok((await api.gql(RESET, { t: token, p: "Brand-New-One9" })).data.resetPassword.access_token);
  assert.match((await api.gql(RESET, { t: token, p: "And-Another-3" })).errors[0].message, /expired or was already used/);
  assert.match((await api.gql(REFRESH, { t: s.refresh_token })).errors[0].message, /sign in again/);
  assert.ok((await api.gql(SIGN_IN, { e: s.email, p: "Brand-New-One9" })).data.signIn);
  assert.equal(outbox.at(-1).key, "passwordChanged");
});

test("turning an account off signs them out and blocks sign-in; owners are protected", async () => {
  const s = await signUp();
  const email = `ama-${unique()}@example.com`;
  const inv = await api.gql(INVITE, { i: [{ email, first_name: "Ama", last_name: "Boateng" }] }, s.access_token);
  const joined = await api.gql(ACCEPT, { t: await linkToken(email, "invite"), p: "Quiet-River-5" });
  const staff = joined.data.acceptInvite;

  const SET = `mutation ($id: ID!, $s: String!) { setUserStatus(user_id: $id, status: $s) { status } }`;
  await api.gql(SET, { id: inv.data.inviteUsers[0].id, s: "disabled" }, s.access_token);
  assert.match((await api.gql(ME, {}, staff.access_token)).errors[0].message, /Please sign in/);
  assert.match((await api.gql(REFRESH, { t: staff.refresh_token })).errors[0].message, /sign in again/);
  assert.match((await api.gql(SIGN_IN, { e: email, p: "Quiet-River-5" })).errors[0].message, /turned off/);

  const self = await api.gql(SET, { id: s.user.id, s: "disabled" }, s.access_token);
  assert.match(self.errors[0].message, /your own account/);
});

test("ownership can be handed over", async () => {
  const s = await signUp();
  const email = `next-${unique()}@example.com`;
  const inv = await api.gql(INVITE, { i: [{ email, first_name: "Next", last_name: "Owner" }] }, s.access_token);
  await api.gql(ACCEPT, { t: await linkToken(email, "invite"), p: "Tall-Mango-26" });
  const res = await api.gql(`mutation ($id: ID!) { transferOwnership(user_id: $id) { is_owner } }`, { id: inv.data.inviteUsers[0].id }, s.access_token);
  assert.equal(res.data.transferOwnership.is_owner, true);
  const me = await api.gql(`{ me { is_owner roles { key } } }`, {}, s.access_token);
  assert.deepEqual(me.data.me, { is_owner: false, roles: [{ key: "hr_admin" }] });
});

test("a company's sign-in page shows its branding by slug", async () => {
  const s = await signUp({ c: "Bolt Logistics", color: "#2563EB" });
  const res = await api.gql(`{ publicCompany(slug: "${s.company.slug}") { name brand_color login_background } }`);
  assert.deepEqual(res.data.publicCompany, { name: "Bolt Logistics", brand_color: "#2563eb", login_background: "dots_waves" });
  assert.equal((await api.gql(`{ publicCompany(slug: "nobody-here") { name } }`)).data.publicCompany, null);
});

// Old addresses forwarding: test/addresses.test.js

test("tokens and sign-up links are stored only as hashes, and passwords never in plain", async () => {
  const s = await signUp();
  const rows = await tenancy.runAs({ companyId: s.company.id }, () => models.AuthToken.findAll());
  assert.ok(rows.length >= 1);
  assert.ok(rows.every((r) => r.token_hash !== s.refresh_token && /^[0-9a-f]{64}$/.test(r.token_hash)));

  const link = await emailToken(s.email, "finishSignUp");
  const pending = await PendingSignup.findOne({ where: { email: s.email } });
  assert.notEqual(pending.token_hash, link);
  assert.match(pending.token_hash, /^[0-9a-f]{64}$/);
  assert.notEqual(pending.password_hash, "Correct-Horse-7");
  assert.match(pending.password_hash, /^\$2[aby]\$/);
});

test("errors come back as 200 with the messages in the body; broken queries stay 400", async () => {
  const post = (query) =>
    fetch(`${api.url}/graphql`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });

  const failed = await post('mutation { signUp(company_name: "", first_name: "", last_name: "", email: "x", password: "") }');
  assert.equal(failed.status, 200);
  const body = await failed.json();
  assert.equal(body.data, null);
  assert.ok(body.errors[0].extensions.fields.some((f) => f.field === "company_name"));

  const broken = await post("{ noSuchField }");
  assert.equal(broken.status, 400);
});

test("passwords need length, an uppercase letter, a number and a symbol, and can't be common or personal", () => {
  const { passwordErrors } = require("../src/helpers/passwords");
  const ctx = { email: "ama.owusu@acme.test", names: ["Ama", "Owusu", "Acme Ghana Ltd"] };
  const why = (p) => passwordErrors(p, ctx)[0]?.message ?? null;

  assert.match(why("Sh0rt!"), /at least 8 characters/);
  assert.match(why("nouppercase1!"), /an uppercase letter$/);
  assert.match(why("NoNumbers!!"), /a number$/);
  assert.match(why("NoSymbols123"), /a symbol$/);
  assert.match(why("lower"), /at least 8 characters, an uppercase letter, a number and a symbol/);
  for (const common of ["Password1!", "P@ssw0rd2024!", "Welcome@2024", "Qwerty123!", "Ab1234567!", "Akwaaba#2025"]) {
    assert.match(why(common), /too common/, common);
  }
  for (const personal of ["Owusu#2024x", "AcmeRocks#9", "Am@Secure77x"]) {
    assert.match(why(personal), /name, email or company/, personal);
  }
  for (const fine of ["Correct-Horse-7", "Zk8#mQ2!xR", "Blue-Kettle-42"]) assert.equal(why(fine), null, fine);
});

test("signing up with a weak password says what's missing", async () => {
  const res = await api.gql(SIGN_UP, { c: "Weak Co", f: "Efua", l: "Asante", e: `efua-${unique()}@example.com`, p: "password" });
  const field = res.errors[0].extensions.fields.find((f) => f.field === "password");
  assert.match(field.message, /an uppercase letter, a number and a symbol/);
});

test("the owner's welcome email and every invite point to the company's own sign-in page", async () => {
  const owner = await signUp({ c: "Bookmark Co" });
  const welcome = await waitForEmail(owner.email, "welcome");
  const link = companyUrl(owner.company);
  assert.match(welcome.subject, /Bookmark Co is ready/);
  assert.equal(welcome.from.name, "StaFlow");
  assert.equal(welcome.vars.signin_url, link);
  assert.ok(welcome.html.includes(link));

  const email = `kofi-${unique()}@example.com`;
  await api.gql(`mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id } }`, { i: [{ email, first_name: "Kofi", last_name: "Mensah" }] }, owner.access_token);
  const invite = await waitForEmail(email, "invite");
  assert.ok(invite.html.includes(link));
});

test("every way of signing in works for someone with a photo, whose link only signed-in people get", async () => {
  const WITH_PHOTO = "access_token refresh_token user { id avatar { id url } }";
  const photo = (res, field, what) => {
    assert.equal(res.errors, undefined, `${what}: ${JSON.stringify(res.errors)}`);
    assert.match(res.data[field].user.avatar.url, /^http/, what);
    return res.data[field];
  };
  const one = await signUp();
  const cid = Number(one.company.id);
  await tenancy.runAs({ companyId: cid }, async () => {
    const file = await models.File.create({ bucket: "private", path: `c/${cid}/me.png`, area: "avatar", owner_type: "user", owner_id: one.user.id, original_name: "me.png", content_type: "image/png", status: "ready" });
    await models.User.update({ avatar_file_id: file.id }, { where: { id: one.user.id } });
  });
  const signIn = (p) => api.gql(`mutation ($e: String!, $p: String!) { signIn(email: $e, password: $p) { ${WITH_PHOTO} } }`, { e: one.email, p });

  const session = photo(await signIn("Correct-Horse-7"), "signIn", "sign in");
  const next = photo(await api.gql(`mutation ($t: String!) { refreshSession(refresh_token: $t) { ${WITH_PHOTO} } }`, { t: session.refresh_token }), "refreshSession", "refresh");
  const url = (await api.gql(`mutation ($t: String!) { handOffSession(refresh_token: $t) }`, { t: next.refresh_token }, next.access_token)).data.handOffSession;
  const code = url.split("#").pop();
  photo(await api.gql(`mutation ($c: String!) { redeemHandOff(code: $c) { ${WITH_PHOTO} } }`, { c: code }), "redeemHandOff", "hand-off");
  await api.gql(`mutation ($e: String!) { forgotPassword(email: $e) }`, { e: one.email });
  photo(await api.gql(`mutation ($t: String!) { resetPassword(token: $t, password: "New-Kettle-42") { ${WITH_PHOTO} } }`, { t: await linkToken(one.email, "resetPassword") }), "resetPassword", "reset");

  // A wrong password still gets nothing
  assert.match((await signIn("Wrong-Horse-7")).errors[0].message, /Incorrect email or password/);

  // Once the subscription has ended they can still sign in, to the page that says so
  await tenancy.runAs({ companyId: cid }, () => models.Company.update({ trial_ends_at: "2020-01-01" }, { where: { id: cid } }));
  const ended = photo(await signIn("New-Kettle-42"), "signIn", "ended");
  assert.match((await api.gql("{ me { avatar { url } } }", {}, ended.access_token)).data.me.avatar.url, /^http/);
  assert.ok((await api.gql("{ departments { id } }", {}, ended.access_token)).errors, "the rest still refuses");
});

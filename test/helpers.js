// Shared by the tests: runs against staflow_test (NODE_ENV=test).
process.env.NODE_ENV = "test";
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const { Client } = require("pg");

// Empties every table, as the owner (row-level security doesn't apply)
async function resetDb() {
  const client = new Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await client.connect();
  const { rows } = await client.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'SequelizeMeta'`,
  );
  if (rows.length) {
    await client.query(
      `TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`,
    );
  }
  await client.end();
  require("fs").rmSync(require("path").join(__dirname, "../uploads-test"), { recursive: true, force: true });
}

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter += 1)}`;

// A company with its owner
async function makeCompany(name = "Acme") {
  const { createCompany } = require("../src/helpers/companies");
  const u = unique();
  return createCompany(
    // Complete, so every module is open (test/plans.test.js tries the
    // others), with a month of free time so it can use StaFlow
    // (src/helpers/subscription.js)
    { name: `${name} ${u}`, plan: "complete", trial_ends_at: new Date(Date.now() + 30 * 86400000) },
    { email: `owner-${u}@example.com`, first_name: "Ama", last_name: name, status: "active" },
  );
}

module.exports = { resetDb, makeCompany, unique };

// Starts the app on a free port; returns { url, gql(query, variables, token), close }
async function startServer() {
  const app = require("../src/server");
  const server = await new Promise((resolve) => {
    // 127.0.0.1 by name: otherwise another program here may hold the same port on it
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  // Links the API hands out point at this server
  process.env.API_URL = url;
  const gql = async (query, variables = {}, token) => {
    const res = await fetch(`${url}/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query, variables }),
    });
    return res.json();
  };
  return { url, gql, close: () => new Promise((r) => server.close(r)) };
}

const tokenFor = (user) => require("../src/helpers/jwt").signAccess(user);

module.exports.startServer = startServer;
module.exports.tokenFor = tokenFor;

// Signs up a company through the API and invites `staff` people, who join.
// Returns { owner: session, staff: [session], company }
async function companyWithStaff(api, { name = "Acme", color, staff = 2 } = {}) {
  const SESSION = "access_token refresh_token user { id email first_name employee_number } company { id slug brand_color }";
  const ownerEmail = `owner-${unique()}@example.com`;
  const owner = await signUpCompany(api, { c: `${name} ${unique()}`, f: "Ama", l: "Owusu", e: ownerEmail, p: "Correct-Horse-7", color }, SESSION);
  const people = Array.from({ length: staff }, (_, i) => ({
    email: `staff${i}-${unique()}@example.com`,
    first_name: ["Kofi", "Efua", "Yaw", "Akosua", "Kwame"][i % 5],
    last_name: ["Mensah", "Asante", "Boateng", "Owusu", "Darko"][i % 5],
  }));
  const sessions = [];
  if (people.length) {
    const inv = await api.gql(`mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id } }`, { i: people }, owner.access_token);
    if (inv.errors) throw new Error(JSON.stringify(inv.errors));
    for (const p of people) {
      const mail = await waitForEmail(p.email, "invite");
      const token = mail.vars.button.url.split("/invite/").pop();
      const joined = await api.gql(
        `mutation ($t: String!) { acceptInvite(token: $t, password: "Blue-Kettle-42") { ${SESSION} } }`,
        { t: token },
      );
      sessions.push(joined.data.acceptInvite);
    }
  }
  return { owner, staff: sessions, company: owner.company };
}

module.exports.companyWithStaff = companyWithStaff;

const SIGN_UP = `mutation ($c: String!, $f: String!, $l: String!, $e: String!, $p: String!, $color: String) {
  signUp(company_name: $c, first_name: $f, last_name: $l, email: $e, password: $p, brand_color: $color)
}`;

// The token in the newest email of this kind to this address
async function emailToken(to, key) {
  const mail = await waitForEmail(`${to}`.trim().toLowerCase(), key);
  return mail.vars.button.url.split(/token=|invite\//).pop();
}

// Signs up the way people do: the form, then the link in the email.
// vars: { c, f, l, e, p, color }; fields: what to return from the session
async function signUpCompany(api, vars, fields) {
  const res = await api.gql(SIGN_UP, vars);
  if (res.errors) throw new Error(JSON.stringify(res.errors));
  const token = await emailToken(vars.e, "finishSignUp");
  // The tests sign up the same names many times: once the name's own
  // addresses are taken, pick one (as the finish page asks people to)
  const where = await api.gql(`query ($t: String!) { signUpAddress(token: $t) { address } }`, { t: token });
  const address = where.data?.signUpAddress?.address ? null : `test-${unique()}`;
  const done = await api.gql(`mutation ($t: String!, $a: String) { finishSignUp(token: $t, address: $a) { ${fields} } }`, { t: token, a: address });
  if (done.errors) throw new Error(JSON.stringify(done.errors));
  return done.data.finishSignUp;
}

module.exports.SIGN_UP = SIGN_UP;
module.exports.emailToken = emailToken;
module.exports.signUpCompany = signUpCompany;

// Waits for an email (they're sent without holding up the request)
async function waitForEmail(to, key, timeout = 2000) {
  const { outbox } = require("../src/helpers/email");
  const end = Date.now() + timeout;
  for (;;) {
    const mail = [...outbox].reverse().find((m) => m.to === to && m.key === key);
    if (mail) return mail;
    if (Date.now() > end) throw new Error(`No ${key} email to ${to}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

module.exports.waitForEmail = waitForEmail;

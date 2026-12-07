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
    { name: `${name} ${u}` },
    { email: `owner-${u}@example.com`, first_name: "Ama", last_name: name, status: "active" },
  );
}

module.exports = { resetDb, makeCompany, unique };

// Starts the app on a free port; returns { url, gql(query, variables, token), close }
async function startServer() {
  const app = require("../src/server");
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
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
  const up = await api.gql(
    `mutation ($c: String!, $e: String!, $color: String) { signUp(company_name: $c, first_name: "Ama", last_name: "Owusu", email: $e, password: "correct horse", brand_color: $color) { ${SESSION} } }`,
    { c: `${name} ${unique()}`, e: ownerEmail, color },
  );
  if (up.errors) throw new Error(JSON.stringify(up.errors));
  const owner = up.data.signUp;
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
        `mutation ($t: String!) { acceptInvite(token: $t, password: "staff password") { ${SESSION} } }`,
        { t: token },
      );
      sessions.push(joined.data.acceptInvite);
    }
  }
  return { owner, staff: sessions, company: owner.company };
}

module.exports.companyWithStaff = companyWithStaff;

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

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

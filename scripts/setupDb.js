// One-off local setup: creates the app's database role (which row-level
// security applies to) and the dev and test databases, owned by you.
// Run as a Postgres superuser or a role that can create roles and databases:
//   yarn db:setup
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const { Client } = require("pg");

const role = process.env.APP_DB_ROLE || "staflow_app";
const password = process.env.APP_DB_PASSWORD || "staflow_app";
const dbName = (url) => new URL(url).pathname.replace(/^\//, "");

(async () => {
  const admin = new URL(process.env.MIGRATION_DATABASE_URL);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();

  const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
  if (rowCount) {
    console.log(`Role ${role} already exists`);
  } else {
    // NOBYPASSRLS: the whole point of this role
    await client.query(
      `CREATE ROLE ${role} LOGIN PASSWORD '${password.replace(/'/g, "''")}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    console.log(`Created role ${role}`);
  }

  for (const url of [process.env.MIGRATION_DATABASE_URL, process.env.TEST_MIGRATION_DATABASE_URL]) {
    if (!url) continue;
    const name = dbName(url);
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (exists.rowCount) {
      console.log(`Database ${name} already exists`);
    } else {
      await client.query(`CREATE DATABASE ${name}`);
      console.log(`Created database ${name}`);
    }
    await client.query(`GRANT CONNECT ON DATABASE ${name} TO ${role}`);
  }

  await client.end();
  console.log("Next: yarn migrate (and NODE_ENV=test yarn migrate for tests)");
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

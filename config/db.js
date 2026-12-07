require("dotenv").config({ path: __dirname + "/../.env", quiet: true });

// sequelize-cli reads this to run migrations, so it uses the owner's
// connection (row-level security doesn't apply to the owner).
const base = { dialect: "postgres", logging: false };

module.exports = {
  development: { ...base, url: process.env.MIGRATION_DATABASE_URL },
  test: { ...base, url: process.env.TEST_MIGRATION_DATABASE_URL },
  staging: { ...base, url: process.env.MIGRATION_DATABASE_URL },
  production: { ...base, url: process.env.MIGRATION_DATABASE_URL },
};

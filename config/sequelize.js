require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const { Sequelize } = require("sequelize");
const tenancy = require("../src/utils/tenancy");

// The app's own connection, as APP_DB_ROLE: every table with a company_id
// only shows the signed-in company's rows (see src/utils/tenancy.js).
const url =
  process.env.NODE_ENV === "test" ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;

const sequelize = new Sequelize(url, {
  dialect: "postgres",
  logging: false,
  pool: { max: 10, idle: 10000 },
});

tenancy.install(sequelize);

module.exports = sequelize;

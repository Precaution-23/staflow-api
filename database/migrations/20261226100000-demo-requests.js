"use strict";

// People asking for a demo on the public site. They belong to no company
// yet, so the table has no company_id and no row-level security; only the
// public form writes to it and only the admin portal reads it.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    await queryInterface.createTable("demo_requests", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(120), allowNull: false },
      email: { type: Sequelize.STRING(254), allowNull: false },
      phone: { type: Sequelize.STRING(40) },
      company_name: { type: Sequelize.STRING(200), allowNull: false },
      team_size: { type: Sequelize.STRING(20), allowNull: false },
      preferred_time: { type: Sequelize.STRING(200) },
      message: { type: Sequelize.STRING(2000) },
      status: { type: Sequelize.ENUM("new", "contacted", "booked", "closed"), allowNull: false, defaultValue: "new" },
      admin_note: { type: Sequelize.STRING(1000) },
      admin_name: { type: Sequelize.STRING(120) },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.sequelize.query(`
      CREATE INDEX demo_requests_new ON demo_requests ("createdAt" DESC);
      GRANT SELECT, INSERT, UPDATE ON demo_requests TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("demo_requests");
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_demo_requests_status";');
  },
};

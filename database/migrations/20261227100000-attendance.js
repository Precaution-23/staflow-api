"use strict";

// Attendance (src/helpers/attendance.js): people clock in and out from the
// web app; each clock-in and clock-out records where they were.
//
// - attendance_settings: one row per company. Work hours (HH:MM, the
//   company's time zone) and grace minutes decide who's late or left early;
//   allow_away lets people clock in away from an office (flagged);
//   office_networks are IP addresses or CIDR ranges that count as being at
//   the office (desk staff without location).
// - attendance_sites: offices, a point and a radius in metres.
// - attendance_entries: one clock-in, and its clock-out once there is one.
//   `date` is the company's local date of the clock-in.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const coord = { type: Sequelize.DECIMAL(9, 6) };

    await queryInterface.createTable("attendance_settings", {
      id,
      company_id: { ...company, unique: true },
      start_time: { type: Sequelize.STRING(5), allowNull: false, defaultValue: "08:00" },
      end_time: { type: Sequelize.STRING(5), allowNull: false, defaultValue: "17:00" },
      grace_minutes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 10 },
      allow_away: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      office_networks: { type: Sequelize.ARRAY(Sequelize.STRING(50)), allowNull: false, defaultValue: [] },
      updated_by: { type: Sequelize.INTEGER },
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("attendance_sites", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(120), allowNull: false },
      latitude: { ...coord, allowNull: false },
      longitude: { ...coord, allowNull: false },
      radius_m: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 150 },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      createdAt: now,
      updatedAt: now,
    });

    const side = (p) => ({
      [`${p}_latitude`]: coord,
      [`${p}_longitude`]: coord,
      [`${p}_accuracy_m`]: { type: Sequelize.INTEGER },
      [`${p}_site_id`]: { type: Sequelize.INTEGER, references: { model: "attendance_sites", key: "id" }, onDelete: "SET NULL" },
      [`${p}_where`]: { type: Sequelize.ENUM("site", "network", "away", "unknown"), comment: "At a site, on the office network, away from both, or no location" },
      [`${p}_ip`]: { type: Sequelize.STRING(64) },
    });
    await queryInterface.createTable("attendance_entries", {
      id,
      company_id: company,
      user_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
      date: { type: Sequelize.DATEONLY, allowNull: false },
      clock_in_at: { type: Sequelize.DATE, allowNull: false },
      clock_out_at: { type: Sequelize.DATE },
      ...side("in"),
      ...side("out"),
      note: { type: Sequelize.STRING(500) },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE INDEX attendance_entries_user_date ON attendance_entries (user_id, date);
      CREATE INDEX attendance_entries_date ON attendance_entries (company_id, date);
      CREATE UNIQUE INDEX attendance_entries_one_open ON attendance_entries (user_id) WHERE clock_out_at IS NULL;
      CREATE INDEX attendance_sites_company ON attendance_sites (company_id);
      ${isolate("attendance_settings")}
      ${isolate("attendance_sites")}
      ${isolate("attendance_entries")}
      GRANT SELECT, INSERT, UPDATE ON attendance_settings TO ${APP_ROLE};
      GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_sites TO ${APP_ROLE};
      GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_entries TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await queryInterface.dropTable("attendance_entries");
    await queryInterface.dropTable("attendance_sites");
    await queryInterface.dropTable("attendance_settings");
    await sequelize.query('DROP TYPE IF EXISTS "enum_attendance_entries_in_where"; DROP TYPE IF EXISTS "enum_attendance_entries_out_where";');
  },
};

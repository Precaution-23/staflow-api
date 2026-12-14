"use strict";

// Attendance, step 2 (src/helpers/attendanceTeam.js):
// - attendance_entries.auto_closed: a clock-in nobody clocked out of, closed
//   by the daily job at the end of work hours
// - attendance_entries.corrected_by: who approved a correction that made
//   or changed the entry
// - attendance_corrections: someone asks for a day's times to be fixed (a
//   missed clock-in or out, or a wrong time); their manager, or HR when
//   they have none (approver_id null), decides.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    await queryInterface.addColumn("attendance_entries", "auto_closed", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    await queryInterface.addColumn("attendance_entries", "corrected_by", {
      type: Sequelize.INTEGER,
      references: { model: "users", key: "id" },
      onDelete: "SET NULL",
    });
    const user = (extra = {}) => ({ type: Sequelize.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL", ...extra });
    await queryInterface.createTable("attendance_corrections", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" },
      user_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
      date: { type: Sequelize.DATEONLY, allowNull: false },
      entry_id: { type: Sequelize.INTEGER, references: { model: "attendance_entries", key: "id" }, onDelete: "SET NULL", comment: "The entry to change; none to add one" },
      clock_in_at: { type: Sequelize.DATE, allowNull: false },
      clock_out_at: { type: Sequelize.DATE },
      reason: { type: Sequelize.STRING(500), allowNull: false },
      status: { type: Sequelize.ENUM("pending", "approved", "declined", "cancelled"), allowNull: false, defaultValue: "pending" },
      approver_id: user({ comment: "Their manager when asked; null: HR (attendance.manage)" }),
      decided_by: user(),
      decided_at: { type: Sequelize.DATE },
      decision_note: { type: Sequelize.STRING(500) },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") },
    });
    await sequelize.query(`
      CREATE INDEX attendance_corrections_status ON attendance_corrections (company_id, status);
      CREATE INDEX attendance_corrections_user ON attendance_corrections (user_id, date);
      ${isolate("attendance_corrections")}
      GRANT SELECT, INSERT, UPDATE ON attendance_corrections TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("attendance_corrections");
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_attendance_corrections_status";');
    await queryInterface.removeColumn("attendance_entries", "corrected_by");
    await queryInterface.removeColumn("attendance_entries", "auto_closed");
  },
};

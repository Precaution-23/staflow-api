"use strict";

// Notifications reminding people to clock in and out (src/jobs/clockReminders.js).
// Unlike the other kinds (users.push_muted), these are off until asked for.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("users", "push_clock", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    // The job looks for them in every company every few minutes
    await queryInterface.sequelize.query("CREATE INDEX users_push_clock ON users (company_id) WHERE push_clock");
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("users", "push_clock");
  },
};

"use strict";

// Attendance, step 3: the morning email to managers and HR about the last
// working day (src/jobs/attendance.js) can be turned off
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("attendance_settings", "manager_digest", {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: true,
      comment: "Email managers and HR each working morning about the day before",
    });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("attendance_settings", "manager_digest");
  },
};

"use strict";

// Bringing staff in from a spreadsheet.
//
// - users.email may be empty: drivers, cleaners and others without an email
//   are still staff records (profile, pay, payroll), but can't sign in.
//   Postgres's unique index allows any number of empty emails.
// - users.signs_in: false for people HR added who haven't set up a sign-in
//   (imported staff). They count as active staff (pay runs, reports) but
//   attendance doesn't track them, since they can't clock in. It turns on
//   when they accept a sign-in link.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn("users", "email", { type: Sequelize.STRING(254), allowNull: true });
    await queryInterface.addColumn("users", "signs_in", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn("users", "signs_in");
    await queryInterface.sequelize.query(`DELETE FROM users WHERE email IS NULL`);
    await queryInterface.changeColumn("users", "email", { type: Sequelize.STRING(254), allowNull: false });
  },
};

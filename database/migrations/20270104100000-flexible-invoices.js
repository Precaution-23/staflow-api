"use strict";

// Invoices cover the months the company chooses (1 to 12), not always a
// year, so the main invoice's kind is "plan" rather than "year". Top-ups
// stay "topup". A company can use StaFlow while its free time runs or an
// invoice covers the day (src/helpers/subscription.js).

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TYPE "enum_invoices_kind" RENAME VALUE 'year' TO 'plan';
      ALTER TABLE invoices ALTER COLUMN kind SET DEFAULT 'plan';
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TYPE "enum_invoices_kind" RENAME VALUE 'plan' TO 'year';
      ALTER TABLE invoices ALTER COLUMN kind SET DEFAULT 'year';
    `);
  },
};

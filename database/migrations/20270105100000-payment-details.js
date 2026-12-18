"use strict";

// How companies pay StaFlow: one row (id 1), kept by the StaFlow team in the
// admin portal's Payment details page. Invoices, invoice emails, Settings ›
// Plan and the "subscription ended" page show it (src/helpers/paymentDetails.js).
// It belongs to no company, so it has no row-level security.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const str = (n) => ({ type: Sequelize.STRING(n) });
    await queryInterface.createTable("payment_details", {
      id: { type: Sequelize.INTEGER, primaryKey: true },
      bank_name: str(120),
      bank_account_name: str(160),
      bank_account_number: str(40),
      bank_branch: str(120),
      bank_swift: str(20),
      momo_network: str(40),
      momo_number: str(20),
      momo_name: str(160),
      billing_email: str(254),
      billing_phone: str(30),
      note: str(500),
      updated_by_name: str(120),
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") },
    });
    await queryInterface.sequelize.query(`
      ALTER TABLE payment_details ADD CONSTRAINT payment_details_one_row CHECK (id = 1);
      GRANT SELECT, INSERT, UPDATE ON payment_details TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("payment_details");
  },
};

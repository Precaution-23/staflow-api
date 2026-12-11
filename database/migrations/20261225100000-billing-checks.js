"use strict";

// Keeping a year's invoice in step with the team (src/helpers/billing.js).
// Every 3 months into an invoice's year, the active people are compared
// with the people paid for. A change of 5 people or 10% either way, with 14
// days' warning, brings a top-up invoice (grew) or a credit off the next
// year's invoice (shrank).
//
// - invoices.kind: "year", or "topup" for the extra people part-way
//   through a year (parent_id is that year's invoice)
// - invoices.credit_amount: leavers' credits taken off a year's invoice
// - billing_checks: one row per check that warned, and what came of it

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };

    await queryInterface.addColumn("invoices", "kind", { type: Sequelize.ENUM("year", "topup"), allowNull: false, defaultValue: "year" });
    await queryInterface.addColumn("invoices", "parent_id", { type: Sequelize.INTEGER, references: { model: "invoices", key: "id" }, onDelete: "SET NULL" });
    await queryInterface.addColumn("invoices", "credit_amount", { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 });

    await queryInterface.createTable("billing_checks", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" },
      invoice_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "invoices", key: "id" }, onDelete: "CASCADE" },
      check_on: { type: Sequelize.DATEONLY, allowNull: false, comment: "3, 6 or 9 months into the invoice's year" },
      act_on: { type: Sequelize.DATEONLY, allowNull: false, comment: "The check date, or 14 days after the warning if later" },
      direction: { type: Sequelize.ENUM("grew", "shrank"), allowNull: false },
      status: { type: Sequelize.ENUM("warned", "topup", "credit", "cleared"), allowNull: false, defaultValue: "warned" },
      covered_people: { type: Sequelize.INTEGER, allowNull: false, comment: "Paid for before this check" },
      active_people: { type: Sequelize.INTEGER, allowNull: false },
      people: { type: Sequelize.INTEGER, allowNull: false, comment: "The change, in people billed (at least 20)" },
      months: { type: Sequelize.INTEGER, allowNull: false },
      amount: { type: Sequelize.INTEGER, allowNull: false, comment: "GHS: the top-up, or the credit" },
      topup_invoice_id: { type: Sequelize.INTEGER, references: { model: "invoices", key: "id" }, onDelete: "SET NULL" },
      applied_invoice_id: { type: Sequelize.INTEGER, references: { model: "invoices", key: "id" }, onDelete: "SET NULL" },
      warned_at: { type: Sequelize.DATE },
      done_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX billing_checks_one ON billing_checks (invoice_id, check_on);
      ${isolate("billing_checks")}
      GRANT SELECT, INSERT, UPDATE ON billing_checks TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};

    `);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await queryInterface.dropTable("billing_checks");
    await queryInterface.removeColumn("invoices", "credit_amount");
    await queryInterface.removeColumn("invoices", "parent_id");
    await queryInterface.removeColumn("invoices", "kind");
    await sequelize.query('DROP TYPE IF EXISTS "enum_invoices_kind"; DROP TYPE IF EXISTS "enum_billing_checks_direction"; DROP TYPE IF EXISTS "enum_billing_checks_status";');
  },
};

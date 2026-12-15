"use strict";

// Payroll basics, step 2: pay runs.
//
// - payroll_settings: one row a company, made when first needed. Who gives
//   the second approval, if the company wants one.
// - pay_runs: one a month. draft → review → (second_approval) → approved,
//   when it's locked. It keeps a copy of the PAYE and SSNIT tables it used,
//   so later rate changes never alter it. history is a list of
//   { at, user_id, name, action, note }.
// - pay_run_lines: one a person in the run. Amounts are worked out from
//   basic and items with the run's tables and kept, with the breakdown.
//   details is a copy of how they're paid and their IDs on the day, for
//   payslips and the bank, SSNIT and GRA schedules.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["payroll_settings", "pay_runs", "pay_run_lines"];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const user = { type: Sequelize.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" };
    const money = { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 };

    await queryInterface.createTable("payroll_settings", {
      id,
      company_id: company,
      second_approver_id: user,
      updated_by: { type: Sequelize.INTEGER },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("pay_runs", {
      id,
      company_id: company,
      period: { type: Sequelize.DATEONLY, allowNull: false },
      pay_date: { type: Sequelize.DATEONLY, allowNull: false },
      status: { type: Sequelize.ENUM("draft", "review", "second_approval", "approved"), allowNull: false, defaultValue: "draft" },
      paye_table: { type: Sequelize.JSONB, allowNull: false },
      ssnit_table: { type: Sequelize.JSONB, allowNull: false },
      second_approver_id: user,
      created_by: user,
      submitted_by: user,
      submitted_at: { type: Sequelize.DATE },
      approved_by: user,
      approved_at: { type: Sequelize.DATE },
      second_approved_by: user,
      second_approved_at: { type: Sequelize.DATE },
      history: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("pay_run_lines", {
      id,
      company_id: company,
      pay_run_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "pay_runs", key: "id" }, onDelete: "CASCADE" },
      user_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
      included: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      days_paid: { type: Sequelize.INTEGER, allowNull: false },
      days_in_month: { type: Sequelize.INTEGER, allowNull: false },
      monthly_basic: { type: Sequelize.DECIMAL(12, 2) },
      basic: money,
      pays_ssnit: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      items: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      breakdown: { type: Sequelize.JSONB },
      gross: money,
      employee_ssnit: money,
      employer_ssnit: money,
      tier1: money,
      tier2: money,
      taxable: money,
      paye: money,
      deductions: money,
      net: money,
      employer_cost: money,
      details: { type: Sequelize.JSONB, allowNull: false, defaultValue: {} },
      issues: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      edited: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      note: { type: Sequelize.STRING(500) },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX payroll_settings_one ON payroll_settings (company_id);
      CREATE UNIQUE INDEX pay_runs_month ON pay_runs (company_id, period);
      CREATE UNIQUE INDEX pay_run_lines_one ON pay_run_lines (pay_run_id, user_id);
      CREATE INDEX pay_run_lines_user ON pay_run_lines (user_id);
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "enum_pay_runs_status";`);
  },
};

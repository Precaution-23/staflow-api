"use strict";

// Payroll basics, step 1 (Ghana).
//
// - tax_tables: PAYE bands and SSNIT rates, each in force from a date. They
//   belong to no company: the StaFlow team keeps them in the admin portal
//   and every company reads them. data is JSONB:
//     paye:  { bands: [{ width, rate }] } with the last band's width null
//            (everything above), monthly amounts, rates in percent
//     ssnit: { employee_rate, employer_rate, tier1_rate, tier2_rate, ceiling }
// - payroll_people: who's on payroll and how they're paid. One row a
//   person, made the first time HR changes something; no row means on
//   payroll, pays SSNIT, paid by bank. IDs and bank details stay on the
//   person's profile (employee_profiles).
// - pay_items: the company's allowances and deductions, a fixed amount or
//   a percent of basic salary. Archived rather than deleted.
// - user_pay_items: who gets which item, and how much.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["payroll_people", "pay_items", "user_pay_items"];

// GRA's monthly PAYE bands and SSNIT's rates in force from 1 September 2026
const PAYE_2026 = {
  bands: [
    { width: 588, rate: 0 },
    { width: 80, rate: 5 },
    { width: 100, rate: 10 },
    { width: 2900, rate: 17.5 },
    { width: 16000, rate: 25 },
    { width: 30332, rate: 30 },
    { width: null, rate: 35 },
  ],
};
const SSNIT_2026 = { employee_rate: 5.5, employer_rate: 13, tier1_rate: 13.5, tier2_rate: 5, ceiling: 69000 };

module.exports = {
  PAYE_2026,
  SSNIT_2026,

  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model) => ({ type: Sequelize.INTEGER, allowNull: false, references: { model, key: "id" }, onDelete: "CASCADE" });
    const money = { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 };

    await queryInterface.createTable("tax_tables", {
      id,
      kind: { type: Sequelize.ENUM("paye", "ssnit"), allowNull: false },
      effective_from: { type: Sequelize.DATEONLY, allowNull: false },
      data: { type: Sequelize.JSONB, allowNull: false },
      note: { type: Sequelize.STRING(500) },
      admin_name: { type: Sequelize.STRING(120) },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("payroll_people", {
      id,
      company_id: company,
      user_id: ref("users"),
      on_payroll: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      pays_ssnit: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      payment_method: { type: Sequelize.ENUM("bank", "mobile_money", "cash"), allowNull: false, defaultValue: "bank" },
      momo_network: { type: Sequelize.STRING(40) },
      momo_number: { type: Sequelize.STRING(32) },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("pay_items", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(120), allowNull: false },
      kind: { type: Sequelize.ENUM("allowance", "deduction"), allowNull: false },
      taxable: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      reduces_tax: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      amount_type: { type: Sequelize.ENUM("fixed", "percent"), allowNull: false, defaultValue: "fixed" },
      default_amount: money,
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("user_pay_items", {
      id,
      company_id: company,
      user_id: ref("users"),
      pay_item_id: ref("pay_items"),
      amount: money,
      note: { type: Sequelize.STRING(500) },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX tax_tables_one ON tax_tables (kind, effective_from);
      CREATE UNIQUE INDEX payroll_people_one ON payroll_people (user_id);
      CREATE UNIQUE INDEX pay_items_name ON pay_items (company_id, lower(name));
      CREATE UNIQUE INDEX user_pay_items_one ON user_pay_items (user_id, pay_item_id);
      CREATE INDEX user_pay_items_item ON user_pay_items (pay_item_id);
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON tax_tables, ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);

    await queryInterface.bulkInsert("tax_tables", [
      { kind: "paye", effective_from: "2026-09-01", data: JSON.stringify(PAYE_2026), note: "GRA monthly bands", admin_name: "StaFlow" },
      { kind: "ssnit", effective_from: "2026-09-01", data: JSON.stringify(SSNIT_2026), note: "SSNIT rates and ceiling", admin_name: "StaFlow" },
    ]);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.dropTable("tax_tables");
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_tax_tables_kind";
      DROP TYPE IF EXISTS "enum_payroll_people_payment_method";
      DROP TYPE IF EXISTS "enum_pay_items_kind";
      DROP TYPE IF EXISTS "enum_pay_items_amount_type";
    `);
  },
};

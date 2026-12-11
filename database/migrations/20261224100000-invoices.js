"use strict";

// Invoices the StaFlow team sends companies for their plan: a year at a
// time, in GHS. Each keeps what it was worked out from (plan, price,
// people, free months, discount), so it reads the same later whatever the
// company changes. Numbers (SF-2027-0001) run across all companies.
//
// staflow_invoices() lets the admin portal list them across companies
// (SECURITY DEFINER, read only); changes run as the company (RLS applies).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const int = { type: Sequelize.INTEGER, allowNull: false };

    await queryInterface.createTable("invoices", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" },
      number: { type: Sequelize.STRING(20), allowNull: false, unique: true },
      status: { type: Sequelize.ENUM("unpaid", "paid", "void"), allowNull: false, defaultValue: "unpaid" },
      company_name: { type: Sequelize.STRING(200), allowNull: false },
      bill_to_name: { type: Sequelize.STRING(200) },
      bill_to_email: { type: Sequelize.STRING(254) },
      plan: { type: Sequelize.STRING(20), allowNull: false },
      price: { ...int, comment: "GHS a person a month" },
      active_people: int,
      billed_people: int,
      months: { ...int, defaultValue: 12 },
      free_months: { ...int, defaultValue: 0 },
      discount_percent: { ...int, defaultValue: 0 },
      subtotal: int,
      free_amount: { ...int, defaultValue: 0 },
      discount_amount: { ...int, defaultValue: 0 },
      amount: { ...int, comment: "GHS to pay" },
      period_start: { type: Sequelize.DATEONLY, allowNull: false },
      period_end: { type: Sequelize.DATEONLY, allowNull: false },
      issued_on: { type: Sequelize.DATEONLY, allowNull: false },
      due_on: { type: Sequelize.DATEONLY, allowNull: false },
      note: { type: Sequelize.STRING(1000) },
      sent_to: { type: Sequelize.STRING(254) },
      sent_at: { type: Sequelize.DATE },
      paid_on: { type: Sequelize.DATEONLY },
      payment_reference: { type: Sequelize.STRING(200) },
      void_reason: { type: Sequelize.STRING(500) },
      admin_id: { type: Sequelize.INTEGER, references: { model: "platform_admins", key: "id" }, onDelete: "SET NULL" },
      admin_name: { type: Sequelize.STRING(120) },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE INDEX invoices_company ON invoices (company_id, period_start DESC);
      CREATE SEQUENCE invoice_numbers;
      ${isolate("invoices")}
      GRANT SELECT, INSERT, UPDATE ON invoices TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};

      CREATE FUNCTION staflow_invoices(p_company_id integer, p_invoice_id integer)
        RETURNS SETOF invoices
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT * FROM invoices
          WHERE (p_company_id IS NULL OR company_id = p_company_id)
            AND (p_invoice_id IS NULL OR id = p_invoice_id)
          ORDER BY "createdAt" DESC
          LIMIT 1000
        $$;
      REVOKE ALL ON FUNCTION staflow_invoices(integer, integer) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_invoices(integer, integer) TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query("DROP FUNCTION IF EXISTS staflow_invoices(integer, integer);");
    await queryInterface.dropTable("invoices");
    await sequelize.query('DROP SEQUENCE IF EXISTS invoice_numbers; DROP TYPE IF EXISTS "enum_invoices_status";');
  },
};

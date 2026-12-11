"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A year of a company's plan, invoiced by the StaFlow team
  // (src/helpers/invoices.js works the amounts out)
  class Invoice extends Model {}
  // A new object each time: Sequelize writes into column definitions
  const int = () => ({ type: DataTypes.INTEGER, allowNull: false });
  Invoice.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      number: { type: DataTypes.STRING(20), allowNull: false },
      kind: { type: DataTypes.ENUM("year", "topup"), allowNull: false, defaultValue: "year" },
      parent_id: DataTypes.INTEGER,
      credit_amount: { ...int(), defaultValue: 0 },
      status: { type: DataTypes.ENUM("unpaid", "paid", "void"), allowNull: false, defaultValue: "unpaid" },
      company_name: { type: DataTypes.STRING(200), allowNull: false },
      bill_to_name: DataTypes.STRING(200),
      bill_to_email: DataTypes.STRING(254),
      plan: { type: DataTypes.STRING(20), allowNull: false },
      price: int(),
      active_people: int(),
      billed_people: int(),
      months: { ...int(), defaultValue: 12 },
      free_months: { ...int(), defaultValue: 0 },
      discount_percent: { ...int(), defaultValue: 0 },
      subtotal: int(),
      free_amount: { ...int(), defaultValue: 0 },
      discount_amount: { ...int(), defaultValue: 0 },
      amount: int(),
      period_start: { type: DataTypes.DATEONLY, allowNull: false },
      period_end: { type: DataTypes.DATEONLY, allowNull: false },
      issued_on: { type: DataTypes.DATEONLY, allowNull: false },
      due_on: { type: DataTypes.DATEONLY, allowNull: false },
      note: DataTypes.STRING(1000),
      sent_to: DataTypes.STRING(254),
      sent_at: DataTypes.DATE,
      paid_on: DataTypes.DATEONLY,
      payment_reference: DataTypes.STRING(200),
      void_reason: DataTypes.STRING(500),
      admin_id: DataTypes.INTEGER,
      admin_name: DataTypes.STRING(120),
    },
    { sequelize, modelName: "Invoice", tableName: "invoices" },
  );
  stampCompany(Invoice);
  return Invoice;
};

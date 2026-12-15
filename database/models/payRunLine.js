"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One person's pay in a pay run
  class PayRunLine extends Model {
    static associate({ PayRun, User }) {
      PayRunLine.belongsTo(PayRun, { as: "run", foreignKey: "pay_run_id" });
      PayRunLine.belongsTo(User, { as: "user", foreignKey: "user_id" });
    }
  }
  // A new object each time: Sequelize writes the column name into it
  const money = () => ({ type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 });
  PayRunLine.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      pay_run_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      included: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      // Joiners and leavers: the calendar days they're paid for
      days_paid: { type: DataTypes.INTEGER, allowNull: false },
      days_in_month: { type: DataTypes.INTEGER, allowNull: false },
      // Their monthly salary; empty when it isn't a monthly GHS salary
      monthly_basic: DataTypes.DECIMAL(12, 2),
      // Basic for this run (prorated, or as HR changed it)
      basic: money(),
      pays_ssnit: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      // [{ pay_item_id, name, kind, taxable, reduces_tax, amount_type, amount }]
      items: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      breakdown: DataTypes.JSONB,
      gross: money(),
      employee_ssnit: money(),
      employer_ssnit: money(),
      tier1: money(),
      tier2: money(),
      taxable: money(),
      paye: money(),
      deductions: money(),
      net: money(),
      employer_cost: money(),
      // How they're paid and their IDs, as they were: for payslips and schedules
      details: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
      issues: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      edited: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      note: DataTypes.STRING(500),
    },
    { sequelize, modelName: "PayRunLine", tableName: "pay_run_lines" },
  );
  stampCompany(PayRunLine);
  return PayRunLine;
};

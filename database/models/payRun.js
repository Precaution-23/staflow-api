"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A month's pay: draft → review → (second_approval) → approved (locked)
  class PayRun extends Model {
    static associate({ PayRunLine }) {
      PayRun.hasMany(PayRunLine, { as: "lines", foreignKey: "pay_run_id" });
    }
  }
  PayRun.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      // The first day of the month paid
      period: { type: DataTypes.DATEONLY, allowNull: false },
      pay_date: { type: DataTypes.DATEONLY, allowNull: false },
      status: { type: DataTypes.ENUM("draft", "review", "second_approval", "approved"), allowNull: false, defaultValue: "draft" },
      // Copies of the tax tables used: { effective_from, data }
      paye_table: { type: DataTypes.JSONB, allowNull: false },
      ssnit_table: { type: DataTypes.JSONB, allowNull: false },
      // Who must give the second approval, fixed when it's sent for review
      second_approver_id: DataTypes.INTEGER,
      created_by: DataTypes.INTEGER,
      submitted_by: DataTypes.INTEGER,
      submitted_at: DataTypes.DATE,
      approved_by: DataTypes.INTEGER,
      approved_at: DataTypes.DATE,
      second_approved_by: DataTypes.INTEGER,
      second_approved_at: DataTypes.DATE,
      // [{ at, user_id, name, action, note }]
      history: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    },
    { sequelize, modelName: "PayRun", tableName: "pay_runs" },
  );
  stampCompany(PayRun);
  return PayRun;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A quarterly check of a year's invoice against the team, once it has
  // warned the company (src/helpers/billing.js)
  class BillingCheck extends Model {}
  const int = () => ({ type: DataTypes.INTEGER, allowNull: false });
  BillingCheck.init(
    {
      company_id: int(),
      invoice_id: int(),
      check_on: { type: DataTypes.DATEONLY, allowNull: false },
      act_on: { type: DataTypes.DATEONLY, allowNull: false },
      direction: { type: DataTypes.ENUM("grew", "shrank"), allowNull: false },
      status: { type: DataTypes.ENUM("warned", "topup", "credit", "cleared"), allowNull: false, defaultValue: "warned" },
      covered_people: int(),
      active_people: int(),
      people: int(),
      months: int(),
      amount: int(),
      topup_invoice_id: DataTypes.INTEGER,
      applied_invoice_id: DataTypes.INTEGER,
      warned_at: DataTypes.DATE,
      done_at: DataTypes.DATE,
    },
    { sequelize, modelName: "BillingCheck", tableName: "billing_checks" },
  );
  stampCompany(BillingCheck);
  return BillingCheck;
};

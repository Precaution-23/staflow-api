"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Whether someone is on payroll and how they're paid; no row: the defaults
  class PayrollPerson extends Model {}
  PayrollPerson.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      on_payroll: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      pays_ssnit: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      payment_method: { type: DataTypes.ENUM("bank", "mobile_money", "cash"), allowNull: false, defaultValue: "bank" },
      momo_network: DataTypes.STRING(40),
      momo_number: DataTypes.STRING(32),
    },
    { sequelize, modelName: "PayrollPerson", tableName: "payroll_people" },
  );
  stampCompany(PayrollPerson);
  return PayrollPerson;
};

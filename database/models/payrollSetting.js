"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A company's payroll settings: one row, made when first needed
  class PayrollSetting extends Model {
    static async current(options = {}) {
      return (await PayrollSetting.findOne(options)) ?? PayrollSetting.create({}, options);
    }
  }
  PayrollSetting.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      // Gives the final approval to every pay run, after HR's; none: HR's is enough
      second_approver_id: DataTypes.INTEGER,
      updated_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "PayrollSetting", tableName: "payroll_settings" },
  );
  stampCompany(PayrollSetting);
  return PayrollSetting;
};

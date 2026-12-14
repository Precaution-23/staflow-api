"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // An allowance or deduction in the company's catalogue; archived, not deleted
  class PayItem extends Model {}
  PayItem.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(120), allowNull: false },
      kind: { type: DataTypes.ENUM("allowance", "deduction"), allowNull: false },
      taxable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      reduces_tax: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      amount_type: { type: DataTypes.ENUM("fixed", "percent"), allowNull: false, defaultValue: "fixed" },
      default_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    },
    { sequelize, modelName: "PayItem", tableName: "pay_items" },
  );
  stampCompany(PayItem);
  return PayItem;
};

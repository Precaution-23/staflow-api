"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Something the company stands for; rated at year end
  class CompanyValue extends Model {
  }
  CompanyValue.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: DataTypes.STRING(500),
    },
    { sequelize, modelName: "CompanyValue", tableName: "company_values" },
  );
  stampCompany(CompanyValue);
  return CompanyValue;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A benefit in the company's catalogue; archived, not deleted
  class Benefit extends Model {}
  Benefit.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(150), allowNull: false },
      category: { type: DataTypes.ENUM("health", "pension", "insurance", "allowance", "other"), defaultValue: "other" },
      provider: DataTypes.STRING(150),
      description: DataTypes.TEXT,
      active: { type: DataTypes.BOOLEAN, defaultValue: true },
    },
    { sequelize, modelName: "Benefit", tableName: "benefits" },
  );
  stampCompany(Benefit);
  return Benefit;
};

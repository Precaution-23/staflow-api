"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone enrolled in a benefit
  class UserBenefit extends Model {}
  UserBenefit.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      benefit_id: { type: DataTypes.INTEGER, allowNull: false },
      reference: DataTypes.STRING(150),
      coverage_start: DataTypes.DATEONLY,
      coverage_end: DataTypes.DATEONLY,
      dependants: DataTypes.TEXT,
      notes: DataTypes.TEXT,
    },
    { sequelize, modelName: "UserBenefit", tableName: "user_benefits" },
  );
  stampCompany(UserBenefit);
  return UserBenefit;
};

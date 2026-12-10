"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // The manager's year-end rating of one company value
  class PerformanceAgreementValue extends Model {
  }
  PerformanceAgreementValue.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      agreement_id: { type: DataTypes.INTEGER, allowNull: false },
      company_value_id: { type: DataTypes.INTEGER, allowNull: false },
      rating: DataTypes.SMALLINT,
      comments: DataTypes.TEXT,
    },
    { sequelize, modelName: "PerformanceAgreementValue", tableName: "performance_agreement_values" },
  );
  stampCompany(PerformanceAgreementValue);
  return PerformanceAgreementValue;
};

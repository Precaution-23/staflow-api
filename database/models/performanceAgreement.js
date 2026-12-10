"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One person's performance agreement for a year
  class PerformanceAgreement extends Model {
    static associate({ PerformanceObjective, PerformanceAgreementValue }) {
      PerformanceAgreement.hasMany(PerformanceObjective, { as: "objectives", foreignKey: "agreement_id" });
      PerformanceAgreement.hasMany(PerformanceAgreementValue, { as: "values", foreignKey: "agreement_id" });
    }
  }
  PerformanceAgreement.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      employee_id: { type: DataTypes.INTEGER, allowNull: false },
      manager_id: DataTypes.INTEGER,
      period_year: { type: DataTypes.INTEGER, allowNull: false },
      role: DataTypes.STRING(150),
      status: { type: DataTypes.ENUM("draft", "sent", "active", "completed"), defaultValue: "draft" },
      sent_at: DataTypes.DATE,
      agreed_at: DataTypes.DATE,
      change_request: DataTypes.TEXT,
      employee_initial_review_at: DataTypes.DATE,
      manager_initial_review_at: DataTypes.DATE,
      employee_final_review_at: DataTypes.DATE,
      manager_final_review_at: DataTypes.DATE,
      employee_initial_comments: DataTypes.TEXT,
      manager_initial_comments: DataTypes.TEXT,
      employee_comments: DataTypes.TEXT,
      manager_comments: DataTypes.TEXT,
      development_areas: DataTypes.TEXT,
      training_recommendations: DataTypes.TEXT,
      score: DataTypes.FLOAT,
      band: DataTypes.STRING(100),
      completed_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "PerformanceAgreement", tableName: "performance_agreements" },
  );
  stampCompany(PerformanceAgreement);
  return PerformanceAgreement;
};

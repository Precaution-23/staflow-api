"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobApplicationEvaluation extends Model {
    static associate({ JobApplication }) {
      JobApplicationEvaluation.belongsTo(JobApplication, { foreignKey: "job_application_id" });
    }
  }
  JobApplicationEvaluation.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_interview_id: { type: DataTypes.INTEGER, allowNull: false },
      evaluator_id: { type: DataTypes.INTEGER, allowNull: false },
      evaluation_form_id: DataTypes.INTEGER,
      form_name: { type: DataTypes.STRING(120), allowNull: false },
      criteria: { type: DataTypes.JSONB, allowNull: false },
      comments: DataTypes.TEXT,
      recommendation: DataTypes.TEXT,
      status: { type: DataTypes.STRING(16), defaultValue: "draft" },
      score: DataTypes.DECIMAL(5, 2),
      submitted_at: DataTypes.DATE,
    },
    { sequelize, modelName: "JobApplicationEvaluation", tableName: "job_application_evaluations" },
  );

  stampCompany(JobApplicationEvaluation);
  return JobApplicationEvaluation;
};

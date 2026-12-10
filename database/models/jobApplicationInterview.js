"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobApplicationInterview extends Model {
    static associate({ JobApplication }) {
      JobApplicationInterview.belongsTo(JobApplication, { foreignKey: "job_application_id" });
    }
  }
  JobApplicationInterview.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      scheduled_at: { type: DataTypes.DATE, allowNull: false },
      duration_minutes: { type: DataTypes.INTEGER, defaultValue: 60 },
      mode: { type: DataTypes.STRING(16), allowNull: false },
      location: DataTypes.STRING(255),
      instructions: DataTypes.TEXT,
      interviewer_ids: { type: DataTypes.ARRAY(DataTypes.INTEGER), defaultValue: [] },
      status: { type: DataTypes.STRING(16), defaultValue: "scheduled" },
      feedback: DataTypes.TEXT,
      outcome: DataTypes.STRING(16),
      scheduled_by: DataTypes.INTEGER,
      completed_by: DataTypes.INTEGER,
      completed_at: DataTypes.DATE,
    },
    { sequelize, modelName: "JobApplicationInterview", tableName: "job_application_interviews" },
  );
  Object.assign(JobApplicationInterview, {
    MODES: ["in_person", "phone", "video"],
    STATUSES: ["scheduled", "completed", "cancelled"],
    OUTCOMES: ["passed", "failed", "undecided"],
  });
  stampCompany(JobApplicationInterview);
  return JobApplicationInterview;
};

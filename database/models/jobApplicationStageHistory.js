"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobApplicationStageHistory extends Model {}
  JobApplicationStageHistory.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      from_stage: DataTypes.STRING(32),
      to_stage: { type: DataTypes.STRING(32), allowNull: false },
      changed_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "JobApplicationStageHistory", tableName: "job_application_stage_history" },
  );

  stampCompany(JobApplicationStageHistory);
  return JobApplicationStageHistory;
};

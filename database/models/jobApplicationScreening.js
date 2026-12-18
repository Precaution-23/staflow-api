"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

const STATUSES = ["running", "done", "failed", "paused"];

module.exports = (sequelize, DataTypes) => {
  // One AI check of a candidate's CV against the job (src/helpers/aiScreening.js)
  class JobApplicationScreening extends Model {}
  JobApplicationScreening.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "running" },
      score: DataTypes.SMALLINT,
      summary: DataTypes.TEXT,
      requirements: { type: DataTypes.JSONB, defaultValue: [] },
      strengths: { type: DataTypes.JSONB, defaultValue: [] },
      gaps: { type: DataTypes.JSONB, defaultValue: [] },
      cv_readable: DataTypes.BOOLEAN,
      model: DataTypes.STRING(60),
      input_tokens: DataTypes.INTEGER,
      output_tokens: DataTypes.INTEGER,
      error: DataTypes.STRING(500),
      requested_by: DataTypes.INTEGER,
      finished_at: DataTypes.DATE,
    },
    { sequelize, modelName: "JobApplicationScreening", tableName: "job_application_screenings" },
  );
  Object.assign(JobApplicationScreening, { STATUSES });
  stampCompany(JobApplicationScreening);
  return JobApplicationScreening;
};

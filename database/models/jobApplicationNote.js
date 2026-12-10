"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobApplicationNote extends Model {}
  JobApplicationNote.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      author_id: DataTypes.INTEGER,
      body: { type: DataTypes.TEXT, allowNull: false },
    },
    { sequelize, modelName: "JobApplicationNote", tableName: "job_application_notes" },
  );

  stampCompany(JobApplicationNote);
  return JobApplicationNote;
};

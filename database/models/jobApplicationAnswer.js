"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobApplicationAnswer extends Model {}
  JobApplicationAnswer.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      job_vacancy_question_id: DataTypes.INTEGER,
      label: { type: DataTypes.STRING(500), allowNull: false },
      type: { type: DataTypes.STRING(20), allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      value: DataTypes.JSONB,
    },
    { sequelize, modelName: "JobApplicationAnswer", tableName: "job_application_answers" },
  );

  stampCompany(JobApplicationAnswer);
  return JobApplicationAnswer;
};

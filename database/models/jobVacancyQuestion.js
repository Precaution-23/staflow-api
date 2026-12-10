"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

const TYPES = ["short_text", "long_text", "yes_no", "single_choice", "multiple_choice", "number", "date"];
const CHOICE_TYPES = ["single_choice", "multiple_choice"];

module.exports = (sequelize, DataTypes) => {
  class JobVacancyQuestion extends Model {
    static associate({ JobApplicationAnswer }) {
      JobVacancyQuestion.hasMany(JobApplicationAnswer, { as: "answers", foreignKey: "job_vacancy_question_id" });
    }
  }
  JobVacancyQuestion.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_vacancy_id: { type: DataTypes.INTEGER, allowNull: false },
      label: { type: DataTypes.STRING(500), allowNull: false },
      help_text: DataTypes.TEXT,
      type: { type: DataTypes.STRING(20), allowNull: false },
      options: { type: DataTypes.JSONB, defaultValue: [] },
      required: { type: DataTypes.BOOLEAN, defaultValue: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      archived_at: DataTypes.DATE,
    },
    { sequelize, modelName: "JobVacancyQuestion", tableName: "job_vacancy_questions" },
  );
  Object.assign(JobVacancyQuestion, { TYPES, CHOICE_TYPES });
  stampCompany(JobVacancyQuestion);
  return JobVacancyQuestion;
};

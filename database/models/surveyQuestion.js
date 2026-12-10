"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One question in a survey
  class SurveyQuestion extends Model {}
  SurveyQuestion.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      survey_id: { type: DataTypes.INTEGER, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      type: { type: DataTypes.ENUM("rating", "scale", "single_choice", "multiple_choice", "yes_no", "text"), allowNull: false },
      label: { type: DataTypes.STRING(500), allowNull: false },
      options: { type: DataTypes.JSONB, defaultValue: [] },
      required: { type: DataTypes.BOOLEAN, defaultValue: true },
    },
    { sequelize, modelName: "SurveyQuestion", tableName: "survey_questions" },
  );
  stampCompany(SurveyQuestion);
  return SurveyQuestion;
};

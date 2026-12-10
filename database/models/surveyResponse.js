"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One set of answers; user_id only when the survey isn't anonymous
  class SurveyResponse extends Model {}
  SurveyResponse.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      survey_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: DataTypes.INTEGER,
      department_id: DataTypes.INTEGER,
      answers: { type: DataTypes.JSONB, defaultValue: {} },
    },
    { sequelize, modelName: "SurveyResponse", tableName: "survey_responses", updatedAt: false },
  );
  stampCompany(SurveyResponse);
  return SurveyResponse;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone answered a survey (kept apart from their answers)
  class SurveyParticipant extends Model {}
  SurveyParticipant.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      survey_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      responded_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    },
    { sequelize, modelName: "SurveyParticipant", tableName: "survey_participants", timestamps: false },
  );
  stampCompany(SurveyParticipant);
  return SurveyParticipant;
};

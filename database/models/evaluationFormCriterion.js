"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class EvaluationFormCriterion extends Model {}
  EvaluationFormCriterion.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      evaluation_form_id: { type: DataTypes.INTEGER, allowNull: false },
      title: { type: DataTypes.STRING(200), allowNull: false },
      guidance: DataTypes.TEXT,
      weight: { type: DataTypes.INTEGER, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { sequelize, modelName: "EvaluationFormCriterion", tableName: "evaluation_form_criteria" },
  );
  stampCompany(EvaluationFormCriterion);
  return EvaluationFormCriterion;
};

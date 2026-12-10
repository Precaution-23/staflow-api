"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A manager's check-in on an improvement plan
  class ImprovementPlanReview extends Model {
  }
  ImprovementPlanReview.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      plan_id: { type: DataTypes.INTEGER, allowNull: false },
      stage: { type: DataTypes.ENUM("initial", "mid", "final"), allowNull: false },
      notes: { type: DataTypes.TEXT, allowNull: false },
      reviewed_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "ImprovementPlanReview", tableName: "improvement_plan_reviews" },
  );
  stampCompany(ImprovementPlanReview);
  return ImprovementPlanReview;
};

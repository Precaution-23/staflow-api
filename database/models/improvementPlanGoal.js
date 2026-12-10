"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A goal in an improvement plan
  class ImprovementPlanGoal extends Model {
  }
  ImprovementPlanGoal.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      plan_id: { type: DataTypes.INTEGER, allowNull: false },
      objective_id: DataTypes.INTEGER,
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      goal: { type: DataTypes.STRING(500), allowNull: false },
      resources: DataTypes.TEXT,
      expected_result: DataTypes.TEXT,
      actual_result: DataTypes.TEXT,
      progress: { type: DataTypes.SMALLINT, defaultValue: 0 },
      last_reviewed_at: DataTypes.DATE,
    },
    { sequelize, modelName: "ImprovementPlanGoal", tableName: "improvement_plan_goals" },
  );
  stampCompany(ImprovementPlanGoal);
  return ImprovementPlanGoal;
};

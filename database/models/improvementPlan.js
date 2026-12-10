"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A performance improvement plan (PIP)
  class ImprovementPlan extends Model {
    static associate({ ImprovementPlanGoal, ImprovementPlanReview }) {
      ImprovementPlan.hasMany(ImprovementPlanGoal, { as: "goals", foreignKey: "plan_id" });
      ImprovementPlan.hasMany(ImprovementPlanReview, { as: "reviews", foreignKey: "plan_id" });
    }
  }
  ImprovementPlan.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      employee_id: { type: DataTypes.INTEGER, allowNull: false },
      manager_id: DataTypes.INTEGER,
      agreement_id: DataTypes.INTEGER,
      reason: { type: DataTypes.TEXT, allowNull: false },
      start_date: { type: DataTypes.DATEONLY, allowNull: false },
      end_date: { type: DataTypes.DATEONLY, allowNull: false },
      status: { type: DataTypes.ENUM("draft", "sent", "active", "completed", "cancelled"), defaultValue: "draft" },
      sent_at: DataTypes.DATE,
      accepted_at: DataTypes.DATE,
      employee_comments: DataTypes.TEXT,
      outcome: DataTypes.ENUM("achieved", "not_achieved", "extended"),
      outcome_notes: DataTypes.TEXT,
      completed_at: DataTypes.DATE,
      cancelled_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "ImprovementPlan", tableName: "improvement_plans" },
  );
  stampCompany(ImprovementPlan);
  return ImprovementPlan;
};

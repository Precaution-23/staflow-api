"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One task of a hire's onboarding
  class OnboardingTask extends Model {
    static associate({ Onboarding }) {
      OnboardingTask.belongsTo(Onboarding, { as: "onboarding", foreignKey: "onboarding_id" });
    }
  }
  OnboardingTask.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      onboarding_id: { type: DataTypes.INTEGER, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      title: { type: DataTypes.STRING(200), allowNull: false },
      description: DataTypes.STRING(2000),
      assignee: { type: DataTypes.ENUM("hire", "manager", "hr", "person"), defaultValue: "hr" },
      assignee_user_id: DataTypes.INTEGER,
      signing_template_id: DataTypes.INTEGER,
      due_date: DataTypes.DATEONLY,
      signing_request_id: DataTypes.INTEGER,
      document_error: DataTypes.STRING(500),
      done_at: DataTypes.DATE,
      done_by: DataTypes.INTEGER,
      overdue_reminded_at: DataTypes.DATE,
    },
    { sequelize, modelName: "OnboardingTask", tableName: "onboarding_tasks" },
  );
  stampCompany(OnboardingTask);
  return OnboardingTask;
};

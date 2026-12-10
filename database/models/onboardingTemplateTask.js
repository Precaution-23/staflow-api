"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One task of a checklist template
  class OnboardingTemplateTask extends Model {
    static associate({ OnboardingTemplate }) {
      OnboardingTemplateTask.belongsTo(OnboardingTemplate, { as: "template", foreignKey: "template_id" });
    }
  }
  OnboardingTemplateTask.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      template_id: { type: DataTypes.INTEGER, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      title: { type: DataTypes.STRING(200), allowNull: false },
      description: DataTypes.STRING(2000),
      assignee: { type: DataTypes.ENUM("hire", "manager", "hr", "person"), defaultValue: "hr" },
      assignee_user_id: DataTypes.INTEGER,
      signing_template_id: DataTypes.INTEGER,
      due_days: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { sequelize, modelName: "OnboardingTemplateTask", tableName: "onboarding_template_tasks" },
  );
  stampCompany(OnboardingTemplateTask);
  return OnboardingTemplateTask;
};

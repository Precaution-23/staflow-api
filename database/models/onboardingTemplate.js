"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A reusable onboarding checklist
  class OnboardingTemplate extends Model {
    static associate({ OnboardingTemplateTask }) {
      OnboardingTemplate.hasMany(OnboardingTemplateTask, { as: "tasks", foreignKey: "template_id" });
    }
  }
  OnboardingTemplate.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(150), allowNull: false },
      description: DataTypes.STRING(1000),
      kind: { type: DataTypes.ENUM("onboarding", "offboarding"), defaultValue: "onboarding" },
    },
    { sequelize, modelName: "OnboardingTemplate", tableName: "onboarding_templates" },
  );
  stampCompany(OnboardingTemplate);
  return OnboardingTemplate;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One new hire's onboarding
  class Onboarding extends Model {
    static associate({ OnboardingTask, User }) {
      Onboarding.hasMany(OnboardingTask, { as: "tasks", foreignKey: "onboarding_id" });
      Onboarding.belongsTo(User, { as: "user", foreignKey: "user_id" });
    }
  }
  Onboarding.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      template_id: DataTypes.INTEGER,
      job_application_id: DataTypes.INTEGER,
      template_name: DataTypes.STRING(150),
      start_date: { type: DataTypes.DATEONLY, allowNull: false },
      manager_id: DataTypes.INTEGER,
      started_by: DataTypes.INTEGER,
      status: { type: DataTypes.ENUM("active", "completed", "cancelled"), defaultValue: "active" },
      completed_at: DataTypes.DATE,
      cancelled_at: DataTypes.DATE,
      cancel_reason: DataTypes.STRING(2000),
      first_day_sent_at: DataTypes.DATE,
      kind: { type: DataTypes.ENUM("onboarding", "offboarding"), defaultValue: "onboarding" },
      leave_reason: DataTypes.STRING(30),
      disable_account: { type: DataTypes.BOOLEAN, defaultValue: false },
      account_disabled_at: DataTypes.DATE,
    },
    { sequelize, modelName: "Onboarding", tableName: "onboardings" },
  );
  stampCompany(Onboarding);
  return Onboarding;
};

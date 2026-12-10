"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

const STAGES = ["submitted", "screening", "shortlisted", "interviewing", "offered", "hired", "on_hold", "rejected", "withdrawn"];
// careers_form: the public form; other_job: copied from another job's candidates
const SOURCES = ["careers_form", "referral", "email", "other", "other_job"];

module.exports = (sequelize, DataTypes) => {
  // A candidate for one job opening (see the hiring migration)
  class JobApplication extends Model {
    static associate({ JobVacancy }) {
      JobApplication.belongsTo(JobVacancy, { foreignKey: "job_vacancy_id" });
    }

    fullName() {
      return `${this.first_name} ${this.last_name}`;
    }
  }
  JobApplication.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_vacancy_id: { type: DataTypes.INTEGER, allowNull: false },
      first_name: { type: DataTypes.STRING(100), allowNull: false },
      last_name: { type: DataTypes.STRING(100), allowNull: false },
      email: { type: DataTypes.STRING(254), allowNull: false },
      phone: { type: DataTypes.STRING(32), allowNull: false },
      linkedin_url: DataTypes.STRING(500),
      portfolio_url: DataTypes.STRING(500),
      cv_file_id: { type: DataTypes.INTEGER, allowNull: false },
      cover_letter_file_id: DataTypes.INTEGER,
      source: { type: DataTypes.STRING(32), defaultValue: "careers_form" },
      stage: { type: DataTypes.ENUM(...STAGES), defaultValue: "submitted" },
      stage_changed_by: DataTypes.INTEGER,
      stage_changed_at: DataTypes.DATE,
      open_to_other_roles: { type: DataTypes.BOOLEAN, defaultValue: false },
      source_application_id: DataTypes.INTEGER,
    },
    { sequelize, modelName: "JobApplication", tableName: "job_applications" },
  );
  Object.assign(JobApplication, { STAGES, SOURCES });
  stampCompany(JobApplication);
  return JobApplication;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "internship", "temporary"];
const GENDERS = ["male", "female"];
const MARITAL_STATUSES = ["single", "married", "divorced", "widowed", "separated"];

// Job details: everyone in the company sees them; HR changes them
const JOB_FIELDS = ["job_title", "employment_type", "start_date", "confirmation_date", "work_location", "work_phone"];

// Personal details: only the person and HR see them; the person (or HR) changes them
const PERSONAL_FIELDS = [
  "date_of_birth",
  "gender",
  "marital_status",
  "nationality",
  "personal_phone",
  "personal_email",
  "residential_address",
  "digital_address",
  "national_id_number",
  "social_security_number",
  "tax_id",
  "bank_name",
  "bank_branch",
  "account_name",
  "account_number",
];

module.exports = (sequelize, DataTypes) => {
  // One per person (created on first save)
  class EmployeeProfile extends Model {
    static associate({ User }) {
      EmployeeProfile.belongsTo(User, { foreignKey: "user_id" });
    }

    // The saved profile, or an unsaved blank one
    static async forUser(userId) {
      return (await EmployeeProfile.findOne({ where: { user_id: userId } })) ?? EmployeeProfile.build({ user_id: userId });
    }
  }

  const str = (n) => DataTypes.STRING(n);
  EmployeeProfile.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      job_title: str(120),
      employment_type: DataTypes.ENUM(...EMPLOYMENT_TYPES),
      start_date: DataTypes.DATEONLY,
      confirmation_date: DataTypes.DATEONLY,
      work_location: str(120),
      work_phone: str(32),
      date_of_birth: DataTypes.DATEONLY,
      gender: DataTypes.ENUM(...GENDERS),
      marital_status: DataTypes.ENUM(...MARITAL_STATUSES),
      nationality: str(60),
      personal_phone: str(32),
      personal_email: str(254),
      residential_address: DataTypes.TEXT,
      digital_address: str(32),
      national_id_number: str(32),
      social_security_number: str(32),
      tax_id: str(32),
      bank_name: str(120),
      bank_branch: str(120),
      account_name: str(120),
      account_number: str(64),
    },
    { sequelize, modelName: "EmployeeProfile", tableName: "employee_profiles" },
  );

  Object.assign(EmployeeProfile, { EMPLOYMENT_TYPES, GENDERS, MARITAL_STATUSES, JOB_FIELDS, PERSONAL_FIELDS });
  stampCompany(EmployeeProfile);
  return EmployeeProfile;
};

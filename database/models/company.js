"use strict";
const { Model } = require("sequelize");

module.exports = (sequelize, DataTypes) => {
  class Company extends Model {
    static associate({ User, File }) {
      Company.hasMany(User, { foreignKey: "company_id" });
      Company.belongsTo(File, { as: "logo", foreignKey: "logo_file_id", constraints: false });
      Company.belongsTo(File, { as: "icon", foreignKey: "icon_file_id", constraints: false });
      Company.belongsTo(File, { as: "favicon", foreignKey: "favicon_file_id", constraints: false });
      Company.belongsTo(File, { as: "loginPhoto", foreignKey: "login_photo_file_id", constraints: false });
    }
  }

  Company.init(
    {
      name: { type: DataTypes.STRING(120), allowNull: false },
      legal_name: DataTypes.STRING(200),
      slug: { type: DataTypes.STRING(60), allowNull: false },
      status: { type: DataTypes.ENUM("trial", "active", "suspended"), defaultValue: "trial" },
      trial_ends_at: DataTypes.DATE,
      // helpers/plans.js; during the trial the company has Complete
      plan: { type: DataTypes.ENUM("starter", "growth", "complete"), allowNull: false, defaultValue: "starter" },
      // A pilot's free months: nothing to pay until this date
      free_until: DataTypes.DATEONLY,
      // An upgrade or change the company asked the StaFlow team for
      requested_plan: DataTypes.STRING(20),
      plan_requested_at: DataTypes.DATE,
      // An address change the owner asked for, until the StaFlow team decides
      requested_slug: DataTypes.STRING(50),
      slug_requested_at: DataTypes.DATE,
      slug_request_reason: DataTypes.STRING(300),
      slug_requested_by: DataTypes.STRING(300),
      slug_requested_by_user_id: DataTypes.INTEGER,
      setup_completed_at: DataTypes.DATE,
      country: { type: DataTypes.STRING(2), defaultValue: "GH" },
      timezone: { type: DataTypes.STRING(60), defaultValue: "Africa/Accra" },
      currency: { type: DataTypes.STRING(3), defaultValue: "GHS" },
      date_format: { type: DataTypes.STRING(12), defaultValue: "DD/MM/YYYY" },
      week_start: { type: DataTypes.SMALLINT, defaultValue: 1 },
      brand_color: { type: DataTypes.STRING(7), defaultValue: "#5B4BD6" },
      brand_color_dark: { type: DataTypes.STRING(7), defaultValue: "#8F84E8" },
      logo_file_id: DataTypes.INTEGER,
      icon_file_id: DataTypes.INTEGER,
      favicon_file_id: DataTypes.INTEGER,
      login_background: { type: DataTypes.STRING(20), defaultValue: "dots_waves" },
      login_photo_file_id: DataTypes.INTEGER,
      welcome_message: DataTypes.STRING(500),
      default_theme: { type: DataTypes.ENUM("light", "dark", "system"), defaultValue: "light" },
      employee_number_prefix: { type: DataTypes.STRING(10), defaultValue: "" },
      employee_number_padding: { type: DataTypes.SMALLINT, defaultValue: 4 },
      employee_number_next: { type: DataTypes.INTEGER, defaultValue: 1 },
      show_birthdays: { type: DataTypes.BOOLEAN, defaultValue: true },
      show_anniversaries: { type: DataTypes.BOOLEAN, defaultValue: true },
      email_footer: DataTypes.STRING(1000),
      reply_to_email: DataTypes.STRING(254),
      // AI screening of candidates (helpers/aiScreening.js): off until the
      // company turns it on and agrees to the terms
      ai_screening_enabled: { type: DataTypes.BOOLEAN, defaultValue: false },
      ai_screening_consent_at: DataTypes.DATE,
      ai_screening_consent_by: DataTypes.INTEGER,
      ai_screening_monthly_limit: DataTypes.INTEGER,
    },
    { sequelize, modelName: "Company", tableName: "companies" },
  );

  return Company;
};

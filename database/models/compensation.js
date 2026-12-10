"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One pay change for a person
  class Compensation extends Model {}
  Compensation.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      effective_date: DataTypes.DATEONLY,
      pay_schedule: { type: DataTypes.ENUM("salary", "hourly"), allowNull: false },
      pay_type: { type: DataTypes.ENUM("full_time", "part_time"), allowNull: false },
      pay_rate: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      currency: { type: DataTypes.STRING(3), allowNull: false },
      pay_per: { type: DataTypes.ENUM("month", "week", "day", "hour"), allowNull: false },
      overtime_status: { type: DataTypes.ENUM("exempt", "non_exempt"), allowNull: false },
      change_reason: DataTypes.ENUM("new_hire", "salary_increment", "promotion", "transition_to_full_time", "other"),
      comment: DataTypes.TEXT,
      custom_values: { type: DataTypes.JSONB, defaultValue: [] },
      job_application_offer_id: DataTypes.INTEGER,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "Compensation", tableName: "compensations" },
  );
  stampCompany(Compensation);
  return Compensation;
};

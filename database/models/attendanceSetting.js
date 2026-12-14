"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A company's attendance settings: one row, made when first needed
  class AttendanceSetting extends Model {
    static async current(options = {}) {
      return (await AttendanceSetting.findOne(options)) ?? AttendanceSetting.create({}, options);
    }
  }
  AttendanceSetting.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      // HH:MM in the company's time zone
      start_time: { type: DataTypes.STRING(5), allowNull: false, defaultValue: "08:00" },
      end_time: { type: DataTypes.STRING(5), allowNull: false, defaultValue: "17:00" },
      grace_minutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 10 },
      allow_away: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      office_networks: { type: DataTypes.ARRAY(DataTypes.STRING(50)), allowNull: false, defaultValue: [] },
      // Email managers and HR each working morning about the day before
      manager_digest: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      updated_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "AttendanceSetting", tableName: "attendance_settings" },
  );
  stampCompany(AttendanceSetting);
  return AttendanceSetting;
};

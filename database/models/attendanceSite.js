"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // An office people clock in at: a point and a radius
  class AttendanceSite extends Model {}
  AttendanceSite.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(120), allowNull: false },
      latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
      longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
      radius_m: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 150 },
      active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    },
    { sequelize, modelName: "AttendanceSite", tableName: "attendance_sites" },
  );
  stampCompany(AttendanceSite);
  return AttendanceSite;
};

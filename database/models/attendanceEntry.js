"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A clock-in, and its clock-out once there is one
  class AttendanceEntry extends Model {
    static associate({ User, AttendanceSite }) {
      AttendanceEntry.belongsTo(User, { foreignKey: "user_id" });
      AttendanceEntry.belongsTo(AttendanceSite, { foreignKey: "in_site_id", as: "inSite" });
      AttendanceEntry.belongsTo(AttendanceSite, { foreignKey: "out_site_id", as: "outSite" });
    }
  }
  const side = (p) => ({
    [`${p}_latitude`]: DataTypes.DECIMAL(9, 6),
    [`${p}_longitude`]: DataTypes.DECIMAL(9, 6),
    [`${p}_accuracy_m`]: DataTypes.INTEGER,
    [`${p}_site_id`]: DataTypes.INTEGER,
    [`${p}_where`]: DataTypes.ENUM("site", "network", "away", "unknown"),
    [`${p}_ip`]: DataTypes.STRING(64),
  });
  AttendanceEntry.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      date: { type: DataTypes.DATEONLY, allowNull: false },
      clock_in_at: { type: DataTypes.DATE, allowNull: false },
      clock_out_at: DataTypes.DATE,
      ...side("in"),
      ...side("out"),
      note: DataTypes.STRING(500),
      auto_closed: { type: DataTypes.BOOLEAN, defaultValue: false },
      corrected_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "AttendanceEntry", tableName: "attendance_entries" },
  );
  stampCompany(AttendanceEntry);
  return AttendanceEntry;
};

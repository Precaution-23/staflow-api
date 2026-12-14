"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A request to fix a day's clock-in or out
  class AttendanceCorrection extends Model {
    static associate({ User, AttendanceEntry }) {
      AttendanceCorrection.belongsTo(User, { foreignKey: "user_id", as: "user" });
      AttendanceCorrection.belongsTo(AttendanceEntry, { foreignKey: "entry_id", as: "entry" });
    }
  }
  AttendanceCorrection.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      date: { type: DataTypes.DATEONLY, allowNull: false },
      entry_id: DataTypes.INTEGER,
      clock_in_at: { type: DataTypes.DATE, allowNull: false },
      clock_out_at: DataTypes.DATE,
      reason: { type: DataTypes.STRING(500), allowNull: false },
      status: { type: DataTypes.ENUM("pending", "approved", "declined", "cancelled"), defaultValue: "pending" },
      approver_id: DataTypes.INTEGER,
      decided_by: DataTypes.INTEGER,
      decided_at: DataTypes.DATE,
      decision_note: DataTypes.STRING(500),
    },
    { sequelize, modelName: "AttendanceCorrection", tableName: "attendance_corrections" },
  );
  stampCompany(AttendanceCorrection);
  return AttendanceCorrection;
};

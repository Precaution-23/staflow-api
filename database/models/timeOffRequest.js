"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone's time off. approver_id is who decides it now; null is the HR
  // queue (see src/helpers/timeOff.js).
  class TimeOffRequest extends Model {
    static associate({ TimeOffType, User, File }) {
      TimeOffRequest.belongsTo(TimeOffType, { as: "type", foreignKey: "type_id" });
      TimeOffRequest.belongsTo(User, { as: "user", foreignKey: "user_id" });
      TimeOffRequest.belongsTo(File, { as: "document", foreignKey: "document_file_id", constraints: false });
    }
  }

  TimeOffRequest.STATUSES = ["pending", "approved", "declined", "withdrawn", "cancelled"];

  TimeOffRequest.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      type_id: { type: DataTypes.INTEGER, allowNull: false },
      start_date: { type: DataTypes.DATEONLY, allowNull: false },
      end_date: { type: DataTypes.DATEONLY, allowNull: false },
      start_half_day: { type: DataTypes.BOOLEAN, defaultValue: false },
      end_half_day: { type: DataTypes.BOOLEAN, defaultValue: false },
      days: {
        type: DataTypes.DECIMAL(5, 1),
        allowNull: false,
        get() {
          return Number(this.getDataValue("days"));
        },
      },
      reason: DataTypes.STRING(1000),
      document_file_id: DataTypes.INTEGER,
      status: { type: DataTypes.ENUM(...TimeOffRequest.STATUSES), defaultValue: "pending" },
      approver_id: DataTypes.INTEGER,
      manager_approved_by: DataTypes.INTEGER,
      manager_approved_at: DataTypes.DATE,
      manager_note: DataTypes.STRING(1000),
      decided_by: DataTypes.INTEGER,
      decided_at: DataTypes.DATE,
      decision_note: DataTypes.STRING(1000),
      cancelled_by: DataTypes.INTEGER,
      cancelled_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "TimeOffRequest", tableName: "time_off_requests" },
  );

  stampCompany(TimeOffRequest);
  return TimeOffRequest;
};

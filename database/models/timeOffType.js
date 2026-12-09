"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

// DECIMAL comes back from Postgres as a string
const decimal = (DataTypes, field) => ({
  type: DataTypes.DECIMAL(5, 1),
  get() {
    const v = this.getDataValue(field);
    return v === null || v === undefined ? null : Number(v);
  },
});

module.exports = (sequelize, DataTypes) => {
  // A kind of leave and its rules
  class TimeOffType extends Model {}

  TimeOffType.DAY_COUNTS = ["working", "calendar"];

  TimeOffType.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      description: DataTypes.STRING(500),
      color: { type: DataTypes.STRING(7), defaultValue: "#7367F0" },
      day_count: { type: DataTypes.ENUM(...TimeOffType.DAY_COUNTS), defaultValue: "working" },
      days_per_year: decimal(DataTypes, "days_per_year"),
      requires_approval: { type: DataTypes.BOOLEAN, defaultValue: true },
      document_after_days: decimal(DataTypes, "document_after_days"),
      min_notice_days: { type: DataTypes.SMALLINT, defaultValue: 0 },
      max_days_per_request: decimal(DataTypes, "max_days_per_request"),
      allow_backdate: { type: DataTypes.BOOLEAN, defaultValue: false },
      allow_half_day: { type: DataTypes.BOOLEAN, defaultValue: true },
      remind_unused: { type: DataTypes.BOOLEAN, defaultValue: false },
      active: { type: DataTypes.BOOLEAN, defaultValue: true },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { sequelize, modelName: "TimeOffType", tableName: "time_off_types" },
  );

  stampCompany(TimeOffType);
  return TimeOffType;
};

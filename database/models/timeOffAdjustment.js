"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Days HR added (or took away, when negative) for one person, type and
  // leave year. There can be several, each with its reason.
  class TimeOffAdjustment extends Model {
    static associate({ TimeOffType, User }) {
      TimeOffAdjustment.belongsTo(TimeOffType, { as: "type", foreignKey: "type_id" });
      TimeOffAdjustment.belongsTo(User, { as: "creator", foreignKey: "created_by", constraints: false });
    }
  }

  TimeOffAdjustment.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      type_id: { type: DataTypes.INTEGER, allowNull: false },
      year_start: { type: DataTypes.DATEONLY, allowNull: false },
      days: {
        type: DataTypes.DECIMAL(5, 1),
        allowNull: false,
        get() {
          return Number(this.getDataValue("days"));
        },
      },
      reason: { type: DataTypes.STRING(500), allowNull: false },
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "TimeOffAdjustment", tableName: "time_off_adjustments" },
  );

  stampCompany(TimeOffAdjustment);
  return TimeOffAdjustment;
};

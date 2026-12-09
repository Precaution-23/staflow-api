"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A company's time off settings: one row, made with the company
  class TimeOffSetting extends Model {
    // The company's row, made if it's missing
    static async current(options = {}) {
      const found = await TimeOffSetting.findOne(options);
      return found ?? TimeOffSetting.create({}, options);
    }
  }

  TimeOffSetting.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      // ISO weekdays: 1 Monday … 7 Sunday
      working_days: { type: DataTypes.ARRAY(DataTypes.SMALLINT), defaultValue: [1, 2, 3, 4, 5] },
      leave_year: { type: DataTypes.ENUM("anniversary", "calendar"), defaultValue: "anniversary" },
      two_step: { type: DataTypes.BOOLEAN, defaultValue: false },
      updated_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "TimeOffSetting", tableName: "time_off_settings" },
  );

  stampCompany(TimeOffSetting);
  return TimeOffSetting;
};

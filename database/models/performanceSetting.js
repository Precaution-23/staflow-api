"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A company's performance settings: one row, made with defaults when first needed
  class PerformanceSetting extends Model {
    // The company's row, made with the default scale if it's missing
    static async current() {
      const found = await PerformanceSetting.findOne();
      return found ?? PerformanceSetting.create(PerformanceSetting.DEFAULTS);
    }
  }
  PerformanceSetting.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      ratings: { type: DataTypes.JSONB, allowNull: false },
      bands: { type: DataTypes.JSONB, allowNull: false },
      agreement_by: DataTypes.STRING(5),
      mid_year_by: DataTypes.STRING(5),
      year_end_by: DataTypes.STRING(5),
      updated_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "PerformanceSetting", tableName: "performance_settings" },
  );
  // yep's five-point scale and overall ratings
  PerformanceSetting.DEFAULTS = {
    ratings: [
      { value: 1, label: "Unsatisfactory" },
      { value: 2, label: "Needs improvement" },
      { value: 3, label: "Meets expectations" },
      { value: 4, label: "Exceeds expectations" },
      { value: 5, label: "Outstanding" },
    ],
    bands: [
      { label: "Unsatisfactory", min: 0, max: 1.99 },
      { label: "Needs improvement", min: 2, max: 2.74 },
      { label: "Meets expectations", min: 2.75, max: 3.49 },
      { label: "Exceeds expectations", min: 3.5, max: 4.24 },
      { label: "Outstanding", min: 4.25, max: 5 },
    ],
    agreement_by: "01-31",
    mid_year_by: "07-15",
    year_end_by: "12-15",
  };
  stampCompany(PerformanceSetting);
  return PerformanceSetting;
};

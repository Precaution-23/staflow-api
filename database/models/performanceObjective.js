"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // An objective in a performance agreement
  class PerformanceObjective extends Model {
  }
  PerformanceObjective.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      agreement_id: { type: DataTypes.INTEGER, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      title: { type: DataTypes.STRING(300), allowNull: false },
      description: DataTypes.STRING(3000),
      weight: { type: DataTypes.FLOAT, allowNull: false },
      progress: { type: DataTypes.SMALLINT, defaultValue: 0 },
      employee_initial_rating: DataTypes.SMALLINT,
      employee_initial_comments: DataTypes.TEXT,
      manager_initial_rating: DataTypes.SMALLINT,
      manager_initial_comments: DataTypes.TEXT,
      employee_final_rating: DataTypes.SMALLINT,
      employee_final_comments: DataTypes.TEXT,
      manager_final_rating: DataTypes.SMALLINT,
      manager_final_comments: DataTypes.TEXT,
    },
    { sequelize, modelName: "PerformanceObjective", tableName: "performance_objectives" },
  );
  stampCompany(PerformanceObjective);
  return PerformanceObjective;
};

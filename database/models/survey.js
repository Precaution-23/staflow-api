"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Questions HR asks everyone or chosen departments
  class Survey extends Model {}
  Survey.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      title: { type: DataTypes.STRING(200), allowNull: false },
      description: DataTypes.TEXT,
      status: { type: DataTypes.ENUM("draft", "open", "closed"), defaultValue: "draft" },
      anonymous: { type: DataTypes.BOOLEAN, defaultValue: true },
      audience: { type: DataTypes.ENUM("everyone", "departments"), defaultValue: "everyone" },
      department_ids: { type: DataTypes.JSONB, defaultValue: [] },
      closes_on: DataTypes.DATEONLY,
      opened_at: DataTypes.DATE,
      closed_at: DataTypes.DATE,
      reminded_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "Survey", tableName: "surveys" },
  );
  stampCompany(Survey);
  return Survey;
};

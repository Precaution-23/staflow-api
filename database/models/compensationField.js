"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // An extra field HR adds to every compensation entry; archived, not deleted
  class CompensationField extends Model {}
  CompensationField.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      label: { type: DataTypes.STRING(200), allowNull: false },
      type: { type: DataTypes.ENUM("text", "number", "date", "choice"), allowNull: false },
      options: { type: DataTypes.JSONB, defaultValue: [] },
      required: { type: DataTypes.BOOLEAN, defaultValue: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      active: { type: DataTypes.BOOLEAN, defaultValue: true },
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "CompensationField", tableName: "compensation_fields" },
  );
  stampCompany(CompensationField);
  return CompensationField;
};

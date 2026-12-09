"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One uploaded version of a company document
  class CompanyDocumentVersion extends Model {
    static associate({ File }) {
      CompanyDocumentVersion.belongsTo(File, { as: "file", foreignKey: "file_id" });
    }
  }

  CompanyDocumentVersion.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      document_id: { type: DataTypes.INTEGER, allowNull: false },
      file_id: { type: DataTypes.INTEGER, allowNull: false },
      version: { type: DataTypes.INTEGER, allowNull: false },
      note: DataTypes.STRING(500),
      uploaded_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "CompanyDocumentVersion", tableName: "company_document_versions" },
  );

  stampCompany(CompanyDocumentVersion);
  return CompanyDocumentVersion;
};

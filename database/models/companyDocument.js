"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A company document (handbook, policy, form). file_id is the current
  // version; every version is in company_document_versions.
  class CompanyDocument extends Model {
    static associate({ DocumentFolder, File, CompanyDocumentDepartment, CompanyDocumentVersion, DocumentAcknowledgement }) {
      CompanyDocument.belongsTo(DocumentFolder, { as: "folder", foreignKey: "folder_id" });
      CompanyDocument.belongsTo(File, { as: "file", foreignKey: "file_id" });
      CompanyDocument.hasMany(CompanyDocumentDepartment, { as: "departments", foreignKey: "document_id" });
      CompanyDocument.hasMany(CompanyDocumentVersion, { as: "versions", foreignKey: "document_id" });
      CompanyDocument.hasMany(DocumentAcknowledgement, { as: "acknowledgements", foreignKey: "document_id" });
    }
  }

  CompanyDocument.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      folder_id: DataTypes.INTEGER,
      title: { type: DataTypes.STRING(150), allowNull: false },
      description: DataTypes.STRING(1000),
      file_id: { type: DataTypes.INTEGER, allowNull: false },
      version: { type: DataTypes.INTEGER, defaultValue: 1 },
      shared_with: { type: DataTypes.ENUM("everyone", "departments"), defaultValue: "everyone" },
      must_read: { type: DataTypes.BOOLEAN, defaultValue: false },
      ack_version: { type: DataTypes.INTEGER, defaultValue: 1 },
      reminded_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
      updated_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "CompanyDocument", tableName: "company_documents" },
  );

  stampCompany(CompanyDocument);
  return CompanyDocument;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A category of personal documents (Settings › Documents)
  class DocumentCategory extends Model {}

  DocumentCategory.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(80), allowNull: false },
      description: DataTypes.STRING(300),
      // The person can't see these documents
      hr_only: { type: DataTypes.BOOLEAN, defaultValue: false },
      // People can add their own
      employee_upload: { type: DataTypes.BOOLEAN, defaultValue: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { sequelize, modelName: "DocumentCategory", tableName: "document_categories" },
  );

  stampCompany(DocumentCategory);
  return DocumentCategory;
};

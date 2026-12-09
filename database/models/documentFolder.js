"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A folder of company documents (Settings › Documents)
  class DocumentFolder extends Model {}

  DocumentFolder.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(80), allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { sequelize, modelName: "DocumentFolder", tableName: "document_folders" },
  );

  stampCompany(DocumentFolder);
  return DocumentFolder;
};

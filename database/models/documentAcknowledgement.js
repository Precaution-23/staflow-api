"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone confirmed they've read a version of a must-read document
  class DocumentAcknowledgement extends Model {}

  DocumentAcknowledgement.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      document_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      version: { type: DataTypes.INTEGER, allowNull: false },
    },
    { sequelize, modelName: "DocumentAcknowledgement", tableName: "document_acknowledgements" },
  );

  stampCompany(DocumentAcknowledgement);
  return DocumentAcknowledgement;
};

"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One file for one person: a contract, an ID copy, a certificate
  class PersonalDocument extends Model {
    static associate({ DocumentCategory, File, User }) {
      PersonalDocument.belongsTo(DocumentCategory, { as: "category", foreignKey: "category_id" });
      PersonalDocument.belongsTo(File, { as: "file", foreignKey: "file_id" });
      PersonalDocument.belongsTo(User, { as: "user", foreignKey: "user_id" });
    }
  }

  PersonalDocument.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      category_id: DataTypes.INTEGER,
      title: { type: DataTypes.STRING(150), allowNull: false },
      notes: DataTypes.STRING(1000),
      file_id: { type: DataTypes.INTEGER, allowNull: false },
      expires_on: DataTypes.DATEONLY,
      uploaded_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "PersonalDocument", tableName: "personal_documents" },
  );

  stampCompany(PersonalDocument);
  return PersonalDocument;
};

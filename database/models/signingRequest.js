"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A PDF sent to people to fill in and sign, or a draft or template of one
  // (see the signing migration)
  class SigningRequest extends Model {
    static associate({ File, User, DocumentCategory, SigningSigner, SigningField }) {
      SigningRequest.belongsTo(File, { as: "file", foreignKey: "file_id" });
      SigningRequest.belongsTo(File, { as: "completedFile", foreignKey: "completed_file_id" });
      SigningRequest.belongsTo(User, { as: "creator", foreignKey: "created_by" });
      SigningRequest.belongsTo(DocumentCategory, { as: "category", foreignKey: "category_id" });
      SigningRequest.hasMany(SigningSigner, { as: "signers", foreignKey: "request_id" });
      SigningRequest.hasMany(SigningField, { as: "fields", foreignKey: "request_id" });
    }
  }

  SigningRequest.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      status: {
        type: DataTypes.ENUM("template", "draft", "sent", "completed", "declined", "cancelled"),
        defaultValue: "draft",
      },
      title: { type: DataTypes.STRING(200), allowNull: false },
      message: DataTypes.STRING(2000),
      file_id: { type: DataTypes.INTEGER, allowNull: false },
      file_sha256: { type: DataTypes.STRING(64), allowNull: false },
      pages: { type: DataTypes.JSONB, defaultValue: [] },
      roles: { type: DataTypes.JSONB, defaultValue: [] },
      signing_order: DataTypes.STRING(20),
      allow_decline: { type: DataTypes.BOOLEAN, defaultValue: false },
      category_id: DataTypes.INTEGER,
      due_date: DataTypes.DATEONLY,
      batch_id: DataTypes.INTEGER,
      template_id: DataTypes.INTEGER,
      completed_file_id: DataTypes.INTEGER,
      completed_sha256: DataTypes.STRING(64),
      sent_at: DataTypes.DATE,
      completed_at: DataTypes.DATE,
      cancelled_at: DataTypes.DATE,
      cancel_reason: DataTypes.STRING(2000),
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "SigningRequest", tableName: "signing_requests" },
  );

  stampCompany(SigningRequest);
  return SigningRequest;
};

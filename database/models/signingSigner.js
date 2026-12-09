"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Who fills in one part of a sent signing request, and how far they got
  class SigningSigner extends Model {
    static associate({ SigningRequest, User }) {
      SigningSigner.belongsTo(SigningRequest, { as: "request", foreignKey: "request_id" });
      SigningSigner.belongsTo(User, { as: "user", foreignKey: "user_id" });
    }
  }

  SigningSigner.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      request_id: { type: DataTypes.INTEGER, allowNull: false },
      role_key: { type: DataTypes.STRING(40), allowNull: false },
      role_label: { type: DataTypes.STRING(100), allowNull: false },
      sign_order: { type: DataTypes.INTEGER, defaultValue: 1 },
      user_id: DataTypes.INTEGER,
      name: { type: DataTypes.STRING(200), allowNull: false },
      email: DataTypes.STRING(255),
      status: { type: DataTypes.ENUM("waiting", "pending", "completed", "declined"), defaultValue: "waiting" },
      notified_at: DataTypes.DATE,
      viewed_at: DataTypes.DATE,
      completed_at: DataTypes.DATE,
      declined_at: DataTypes.DATE,
      decline_reason: DataTypes.STRING(2000),
      ip: DataTypes.STRING(64),
      user_agent: DataTypes.STRING(500),
      reminders_sent: { type: DataTypes.INTEGER, defaultValue: 0 },
      reminded_at: DataTypes.DATE,
      // Outside the company: a link and a one-time code instead of an account
      outside: { type: DataTypes.BOOLEAN, defaultValue: false },
      link_version: { type: DataTypes.INTEGER, defaultValue: 1 },
      link_expires_at: DataTypes.DATE,
      code_hash: DataTypes.STRING(64),
      code_sent_at: DataTypes.DATE,
      code_expires_at: DataTypes.DATE,
      code_attempts: { type: DataTypes.INTEGER, defaultValue: 0 },
      verified_at: DataTypes.DATE,
    },
    { sequelize, modelName: "SigningSigner", tableName: "signing_signers" },
  );

  stampCompany(SigningSigner);
  return SigningSigner;
};

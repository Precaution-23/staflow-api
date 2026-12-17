"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Invite, email verification, password reset and refresh tokens
  // (src/helpers/auth.js). Only hashes are stored.
  class AuthToken extends Model {
    static associate({ User }) {
      AuthToken.belongsTo(User, { foreignKey: "user_id" });
      AuthToken.belongsTo(User, { as: "creator", foreignKey: "created_by" });
    }

    isLive() {
      return !this.used_at && this.expires_at > new Date();
    }
  }

  AuthToken.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      kind: { type: DataTypes.ENUM("invite", "verify_email", "reset_password", "refresh", "handoff"), allowNull: false },
      token_hash: { type: DataTypes.STRING(64), allowNull: false },
      family: DataTypes.UUID,
      expires_at: { type: DataTypes.DATE, allowNull: false },
      used_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
      user_agent: DataTypes.STRING(500),
    },
    { sequelize, modelName: "AuthToken", tableName: "auth_tokens" },
  );

  stampCompany(AuthToken);
  return AuthToken;
};

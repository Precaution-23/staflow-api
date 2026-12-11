"use strict";
const { Model } = require("sequelize");

module.exports = (sequelize, DataTypes) => {
  // A sign-up waiting for its email link (src/helpers/signups.js).
  // Not a company's row: there's no company until the link is clicked.
  class PendingSignup extends Model {
    isLive() {
      return !this.used_at && this.expires_at > new Date();
    }
  }

  PendingSignup.init(
    {
      email: { type: DataTypes.STRING(254), allowNull: false },
      token_hash: { type: DataTypes.STRING(64), allowNull: false },
      company_name: { type: DataTypes.STRING(120), allowNull: false },
      first_name: { type: DataTypes.STRING(80), allowNull: false },
      last_name: { type: DataTypes.STRING(80), allowNull: false },
      password_hash: { type: DataTypes.STRING(100), allowNull: false },
      brand_color: { type: DataTypes.STRING(7), allowNull: false },
      brand_color_dark: { type: DataTypes.STRING(7), allowNull: false },
      // The plan picked on the pricing page; the company has it after its trial
      plan: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "starter" },
      expires_at: { type: DataTypes.DATE, allowNull: false },
      used_at: DataTypes.DATE,
    },
    { sequelize, modelName: "PendingSignup", tableName: "pending_signups" },
  );

  return PendingSignup;
};

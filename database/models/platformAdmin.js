"use strict";
const { Model } = require("sequelize");

module.exports = (sequelize, DataTypes) => {
  // Someone on the StaFlow team: signs in to the admin portal (/admin). Not
  // part of any company.
  class PlatformAdmin extends Model {}
  PlatformAdmin.init(
    {
      email: {
        type: DataTypes.STRING(254),
        allowNull: false,
        set(v) {
          this.setDataValue("email", `${v ?? ""}`.trim().toLowerCase());
        },
      },
      name: { type: DataTypes.STRING(120), allowNull: false },
      password_hash: { type: DataTypes.STRING(100), allowNull: false },
      disabled_at: DataTypes.DATE,
      last_signed_in_at: DataTypes.DATE,
    },
    { sequelize, modelName: "PlatformAdmin", tableName: "platform_admins" },
  );
  return PlatformAdmin;
};

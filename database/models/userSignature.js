"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone's saved signature and initials (PNG data URLs), to reuse
  class UserSignature extends Model {}

  UserSignature.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      signature: DataTypes.TEXT,
      initials: DataTypes.TEXT,
    },
    { sequelize, modelName: "UserSignature", tableName: "user_signatures" },
  );

  stampCompany(UserSignature);
  return UserSignature;
};

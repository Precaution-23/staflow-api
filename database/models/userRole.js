"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone holding a role
  class UserRole extends Model {
    static associate({ Role, User }) {
      UserRole.belongsTo(Role, { foreignKey: "role_id" });
      UserRole.belongsTo(User, { foreignKey: "user_id" });
    }
  }

  UserRole.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      role_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    { sequelize, modelName: "UserRole", tableName: "user_roles" },
  );

  stampCompany(UserRole);
  return UserRole;
};

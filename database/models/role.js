"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");
const { permissionsOf, HR_ADMIN } = require("../../src/helpers/permissions");

module.exports = (sequelize, DataTypes) => {
  // A set of permissions people can be given. key "hr_admin" is the
  // built-in one; it has every permission and can't be changed.
  class Role extends Model {
    static associate({ UserRole }) {
      Role.hasMany(UserRole, { as: "holders", foreignKey: "role_id" });
    }

    isBuiltIn() {
      return !!this.key;
    }

    allPermissions() {
      return permissionsOf(this);
    }

    // The company's HR admin role (created with the company)
    static hrAdmin(options = {}) {
      return Role.findOne({ where: { key: HR_ADMIN.key }, ...options });
    }
  }

  Role.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      key: DataTypes.STRING(30),
      name: { type: DataTypes.STRING(60), allowNull: false },
      description: DataTypes.STRING(300),
      permissions: { type: DataTypes.ARRAY(DataTypes.STRING(60)), defaultValue: [] },
    },
    { sequelize, modelName: "Role", tableName: "roles" },
  );

  stampCompany(Role);
  return Role;
};

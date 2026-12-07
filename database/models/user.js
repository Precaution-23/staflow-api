"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class User extends Model {
    static associate({ Company, File, EmployeeProfile, DepartmentMember, EmergencyContact }) {
      User.belongsTo(Company, { foreignKey: "company_id" });
      User.belongsTo(File, { as: "avatar", foreignKey: "avatar_file_id", constraints: false });
      User.hasOne(EmployeeProfile, { as: "profile", foreignKey: "user_id" });
      User.hasMany(DepartmentMember, { as: "memberships", foreignKey: "user_id" });
      User.hasMany(EmergencyContact, { as: "emergencyContacts", foreignKey: "user_id" });
    }

    fullName() {
      return `${this.first_name} ${this.last_name}`.trim();
    }

    // Owners and HR admins run the company's HR
    isHR() {
      return ["owner", "hr_admin"].includes(this.role);
    }
  }

  User.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      email: {
        type: DataTypes.STRING(254),
        allowNull: false,
        set(v) {
          this.setDataValue("email", `${v ?? ""}`.trim().toLowerCase());
        },
      },
      password_hash: DataTypes.STRING(100),
      first_name: { type: DataTypes.STRING(80), allowNull: false },
      last_name: { type: DataTypes.STRING(80), allowNull: false },
      avatar_file_id: DataTypes.INTEGER,
      status: { type: DataTypes.ENUM("invited", "active", "disabled"), defaultValue: "invited" },
      role: { type: DataTypes.ENUM("owner", "hr_admin", "employee"), defaultValue: "employee" },
      employee_number: DataTypes.STRING(30),
      email_verified_at: DataTypes.DATE,
      last_login_at: DataTypes.DATE,
      theme: DataTypes.ENUM("light", "dark", "system"),
    },
    {
      sequelize,
      modelName: "User",
      tableName: "users",
      defaultScope: { attributes: { exclude: ["password_hash"] } },
      scopes: { withPassword: {} },
    },
  );

  stampCompany(User);
  return User;
};

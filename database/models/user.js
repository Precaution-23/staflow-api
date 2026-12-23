"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class User extends Model {
    static associate({ Company, File, EmployeeProfile, DepartmentMember, EmergencyContact, UserRole, Role }) {
      User.belongsTo(Company, { foreignKey: "company_id" });
      User.belongsTo(File, { as: "avatar", foreignKey: "avatar_file_id", constraints: false });
      User.hasOne(EmployeeProfile, { as: "profile", foreignKey: "user_id" });
      User.hasMany(DepartmentMember, { as: "memberships", foreignKey: "user_id" });
      User.hasMany(EmergencyContact, { as: "emergencyContacts", foreignKey: "user_id" });
      User.hasMany(UserRole, { as: "userRoles", foreignKey: "user_id" });
      User.belongsToMany(Role, { through: UserRole, as: "roles", foreignKey: "user_id", otherKey: "role_id" });
    }

    fullName() {
      return `${this.first_name} ${this.last_name}`.trim();
    }

    // Their roles, A to Z (the HR admin role first)
    async loadRoles() {
      if (!this.roles && this.page) this.roles = (await this.page.roles()).get(this.id) ?? [];
      if (!this.roles) {
        const { Role } = sequelize.models;
        this.roles = await Role.findAll({
          include: [{ association: "holders", where: { user_id: this.id }, attributes: [] }],
          order: [[sequelize.literal("key IS NULL"), "ASC"], ["name", "ASC"]],
        });
      }
      return this.roles;
    }

    // Everything they may do: the owner everything, others what their roles
    // add up to; either way only in the modules the company's plan has
    // (`company`: theirs, when the caller already has it)
    async permissions(theirs = null) {
      const { KEYS } = require("../../src/helpers/permissions");
      const { modulesOf, permissionsIn } = require("../../src/helpers/plans");
      let keys = KEYS;
      if (!this.is_owner) {
        const roles = await this.loadRoles();
        keys = [...new Set(roles.flatMap((r) => r.allPermissions()))].sort((a, b) => KEYS.indexOf(a) - KEYS.indexOf(b));
      }
      const company = theirs ?? (await sequelize.models.Company.findByPk(this.company_id));
      return company ? permissionsIn(keys, modulesOf(company)) : keys;
    }
  }

  User.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      // Empty for staff without an email: they can't sign in
      email: {
        type: DataTypes.STRING(254),
        set(v) {
          this.setDataValue("email", `${v ?? ""}`.trim().toLowerCase() || null);
        },
      },
      password_hash: DataTypes.STRING(100),
      // Kinds of notification they turned off (src/helpers/push.js)
      push_muted: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      // Asked to be reminded to clock in and out
      push_clock: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      first_name: { type: DataTypes.STRING(80), allowNull: false },
      last_name: { type: DataTypes.STRING(80), allowNull: false },
      avatar_file_id: DataTypes.INTEGER,
      status: { type: DataTypes.ENUM("invited", "active", "disabled"), defaultValue: "invited" },
      // The one owner: can always do everything (see helpers/permissions.js)
      is_owner: { type: DataTypes.BOOLEAN, defaultValue: false },
      // false for staff HR added who haven't set up a sign-in (imported):
      // active staff, but attendance doesn't track them
      signs_in: { type: DataTypes.BOOLEAN, defaultValue: true },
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

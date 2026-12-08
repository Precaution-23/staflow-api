"use strict";

// Roles and permissions, in place of the fixed owner / hr_admin / employee.
// - users.is_owner: the one owner, who can always do everything
// - roles: a company's roles. key "hr_admin" is the built-in HR admin role
//   (every permission, can't be changed); custom roles list their
//   permissions (keys from src/helpers/permissions.js)
// - user_roles: who has which roles; a person can have several, or none
// Everyone who was an HR admin gets the HR admin role, so nobody's access
// changes.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const company = {
      type: Sequelize.INTEGER,
      allowNull: false,
      references: { model: "companies", key: "id" },
      onDelete: "CASCADE",
    };

    await queryInterface.createTable("roles", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: company,
      key: { type: Sequelize.STRING(30) },
      name: { type: Sequelize.STRING(60), allowNull: false },
      description: { type: Sequelize.STRING(300) },
      permissions: { type: Sequelize.ARRAY(Sequelize.STRING(60)), allowNull: false, defaultValue: [] },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("user_roles", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: company,
      user_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
      role_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "roles", key: "id" }, onDelete: "CASCADE" },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addColumn("users", "is_owner", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });

    await sequelize.query(`
      CREATE UNIQUE INDEX roles_name_unique ON roles (company_id, lower(name));
      CREATE UNIQUE INDEX roles_key_unique ON roles (company_id, key) WHERE key IS NOT NULL;
      CREATE UNIQUE INDEX user_roles_unique ON user_roles (user_id, role_id);
      CREATE INDEX user_roles_role ON user_roles (role_id);
      CREATE UNIQUE INDEX users_one_owner ON users (company_id) WHERE is_owner;

      UPDATE users SET is_owner = true WHERE role = 'owner';
      INSERT INTO roles (company_id, key, name, description)
        SELECT id, 'hr_admin', 'HR admin', 'Everything except what only the owner can do' FROM companies;
      INSERT INTO user_roles (company_id, user_id, role_id)
        SELECT u.company_id, u.id, r.id FROM users u JOIN roles r ON r.company_id = u.company_id AND r.key = 'hr_admin'
          WHERE u.role = 'hr_admin';

      ALTER TABLE users DROP COLUMN role;
      DROP TYPE IF EXISTS enum_users_role;

      ${isolate("roles")}
      ${isolate("user_roles")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON roles, user_roles TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    await queryInterface.addColumn("users", "role", {
      type: Sequelize.ENUM("owner", "hr_admin", "employee"),
      allowNull: false,
      defaultValue: "employee",
    });
    await sequelize.query(`
      UPDATE users SET role = 'owner' WHERE is_owner;
      UPDATE users SET role = 'hr_admin' WHERE NOT is_owner AND id IN (
        SELECT ur.user_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.key = 'hr_admin');
      DROP INDEX IF EXISTS users_one_owner;
    `);
    await queryInterface.removeColumn("users", "is_owner");
    await queryInterface.dropTable("user_roles");
    await queryInterface.dropTable("roles");
  },
};

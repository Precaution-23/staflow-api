"use strict";

// The company's structure and its people's records:
// - departments: a tree (parent_id), so sub-departments need no extra table
// - department_members: who's in which department; is_lead makes them its
//   manager, is_primary marks their main department (where approvals and
//   "my manager" come from)
// - employee_profiles: one per person; job details (seen by everyone) and
//   personal details (only them and HR)
// - emergency_contacts: several per person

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
    const user = {
      type: Sequelize.INTEGER,
      allowNull: false,
      references: { model: "users", key: "id" },
      onDelete: "CASCADE",
    };

    await queryInterface.createTable("departments", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: company,
      name: { type: Sequelize.STRING(120), allowNull: false },
      description: { type: Sequelize.STRING(500) },
      // A sub-department's parent; a department with children can't be deleted
      parent_id: { type: Sequelize.INTEGER, references: { model: "departments", key: "id" }, onDelete: "RESTRICT" },
      // Order among its siblings
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      createdAt: now,
      updatedAt: now,
    });
    await sequelize.query(`
      CREATE UNIQUE INDEX departments_name_unique
        ON departments (company_id, coalesce(parent_id, 0), lower(name));
    `);

    await queryInterface.createTable("department_members", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: company,
      department_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "departments", key: "id" },
        onDelete: "CASCADE",
      },
      user_id: user,
      is_lead: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      is_primary: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addIndex("department_members", ["department_id", "user_id"], { unique: true });
    await queryInterface.addIndex("department_members", ["company_id", "user_id"]);
    // One lead per department, one main department per person
    await queryInterface.addIndex("department_members", ["department_id"], {
      unique: true,
      where: { is_lead: true },
      name: "department_members_one_lead",
    });
    await queryInterface.addIndex("department_members", ["user_id"], {
      unique: true,
      where: { is_primary: true },
      name: "department_members_one_primary",
    });

    await queryInterface.createTable("employee_profiles", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: company,
      user_id: { ...user, unique: true },

      // Job: everyone in the company sees these; HR changes them
      job_title: { type: Sequelize.STRING(120) },
      employment_type: { type: Sequelize.ENUM("full_time", "part_time", "contract", "internship", "temporary") },
      start_date: { type: Sequelize.DATEONLY },
      confirmation_date: { type: Sequelize.DATEONLY },
      work_location: { type: Sequelize.STRING(120) },
      work_phone: { type: Sequelize.STRING(32) },

      // Personal: only the person and HR see these; the person changes them
      date_of_birth: { type: Sequelize.DATEONLY },
      gender: { type: Sequelize.ENUM("male", "female") },
      marital_status: { type: Sequelize.ENUM("single", "married", "divorced", "widowed", "separated") },
      nationality: { type: Sequelize.STRING(60) },
      personal_phone: { type: Sequelize.STRING(32) },
      personal_email: { type: Sequelize.STRING(254) },
      residential_address: { type: Sequelize.TEXT },
      // Ghana: GhanaPost GPS address
      digital_address: { type: Sequelize.STRING(32) },
      // Ghana: Ghana Card, SSNIT and TIN; named generally for other countries
      national_id_number: { type: Sequelize.STRING(32) },
      social_security_number: { type: Sequelize.STRING(32) },
      tax_id: { type: Sequelize.STRING(32) },
      bank_name: { type: Sequelize.STRING(120) },
      bank_branch: { type: Sequelize.STRING(120) },
      account_name: { type: Sequelize.STRING(120) },
      account_number: { type: Sequelize.STRING(64) },

      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("emergency_contacts", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: company,
      user_id: user,
      name: { type: Sequelize.STRING(120), allowNull: false },
      relationship: { type: Sequelize.STRING(60), allowNull: false },
      phone: { type: Sequelize.STRING(32), allowNull: false },
      alt_phone: { type: Sequelize.STRING(32) },
      email: { type: Sequelize.STRING(254) },
      address: { type: Sequelize.TEXT },
      is_primary: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addIndex("emergency_contacts", ["company_id", "user_id"]);

    await sequelize.query(`
      ${isolate("departments")}
      ${isolate("department_members")}
      ${isolate("employee_profiles")}
      ${isolate("emergency_contacts")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON departments, department_members, employee_profiles, emergency_contacts TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("emergency_contacts");
    await queryInterface.dropTable("employee_profiles");
    await queryInterface.dropTable("department_members");
    await queryInterface.dropTable("departments");
    await queryInterface.sequelize.query(
      "DROP TYPE IF EXISTS enum_employee_profiles_employment_type, enum_employee_profiles_gender, enum_employee_profiles_marital_status",
    );
  },
};

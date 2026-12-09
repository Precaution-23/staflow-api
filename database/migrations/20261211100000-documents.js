"use strict";

// Documents. Two kinds, each with its own tables:
//
// Company documents (handbook, policies, forms), kept by people with
// documents.manage:
// - document_folders: how they're grouped. Companies start with none.
// - company_documents: one document. file_id is its current version. It's
//   shared with everyone, or with chosen departments (their sub-departments
//   included). must_read asks people to confirm they've read it;
//   ack_version is the version they must confirm. A new version can ask
//   everyone again, by raising ack_version to it.
// - company_document_departments: who a "departments" document is shared with
// - company_document_versions: every version uploaded, the current one included
// - document_acknowledgements: who confirmed which version, and when
//
// Personal documents (a contract, an ID copy, a certificate), on a person's
// profile:
// - document_categories: how they're grouped. hr_only hides a category's
//   documents from the person. employee_upload lets people add their own.
//   Companies start with none.
// - personal_documents: one file for one person, with an optional expiry
//   date (reminders go 30 and 7 days before).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = [
  "document_folders",
  "company_documents",
  "company_document_departments",
  "company_document_versions",
  "document_acknowledgements",
  "document_categories",
  "personal_documents",
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = {
      type: Sequelize.INTEGER,
      allowNull: false,
      references: { model: "companies", key: "id" },
      onDelete: "CASCADE",
    };
    const user = (allowNull = true) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model: "users", key: "id" },
      onDelete: allowNull ? "SET NULL" : "CASCADE",
    });
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model, key: "id" },
      onDelete,
    });
    const flag = (defaultValue) => ({ type: Sequelize.BOOLEAN, allowNull: false, defaultValue });
    const position = { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 };

    await queryInterface.createTable("document_folders", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(80), allowNull: false },
      position,
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("company_documents", {
      id,
      company_id: company,
      // Null: not in a folder
      folder_id: ref("document_folders", "SET NULL", true),
      title: { type: Sequelize.STRING(150), allowNull: false },
      description: { type: Sequelize.STRING(1000) },
      file_id: ref("files", "RESTRICT"),
      version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      shared_with: { type: Sequelize.ENUM("everyone", "departments"), allowNull: false, defaultValue: "everyone" },
      must_read: flag(false),
      ack_version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      reminded_at: { type: Sequelize.DATE },
      created_by: user(),
      updated_by: user(),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("company_document_departments", {
      id,
      company_id: company,
      document_id: ref("company_documents"),
      department_id: ref("departments"),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("company_document_versions", {
      id,
      company_id: company,
      document_id: ref("company_documents"),
      file_id: ref("files", "RESTRICT"),
      version: { type: Sequelize.INTEGER, allowNull: false },
      note: { type: Sequelize.STRING(500) },
      uploaded_by: user(),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("document_acknowledgements", {
      id,
      company_id: company,
      document_id: ref("company_documents"),
      user_id: user(false),
      version: { type: Sequelize.INTEGER, allowNull: false },
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("document_categories", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(80), allowNull: false },
      description: { type: Sequelize.STRING(300) },
      hr_only: flag(false),
      employee_upload: flag(false),
      position,
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("personal_documents", {
      id,
      company_id: company,
      user_id: user(false),
      // Null: no category
      category_id: ref("document_categories", "SET NULL", true),
      title: { type: Sequelize.STRING(150), allowNull: false },
      notes: { type: Sequelize.STRING(1000) },
      file_id: ref("files", "RESTRICT"),
      expires_on: { type: Sequelize.DATEONLY },
      uploaded_by: user(),
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX document_folders_name_unique ON document_folders (company_id, lower(name));
      CREATE UNIQUE INDEX document_categories_name_unique ON document_categories (company_id, lower(name));
      CREATE INDEX company_documents_folder ON company_documents (company_id, folder_id);
      CREATE UNIQUE INDEX company_document_departments_unique ON company_document_departments (document_id, department_id);
      CREATE INDEX company_document_versions_document ON company_document_versions (document_id, version);
      CREATE UNIQUE INDEX document_acknowledgements_unique ON document_acknowledgements (document_id, user_id, version);
      CREATE INDEX personal_documents_user ON personal_documents (user_id);
      CREATE INDEX personal_documents_expiry ON personal_documents (company_id, expires_on) WHERE expires_on IS NOT NULL;

      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "enum_company_documents_shared_with"`);
  },
};

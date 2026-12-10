"use strict";

// Pay and benefits, built like yep-api's compensation and benefits.
//
// - compensations: one pay change for a person, in force from
//   effective_date (else the day it was recorded). The newest one in force
//   is their current pay; later-dated ones are upcoming. custom_values keeps
//   a snapshot of HR's extra fields: [{ field_id, label, type, value }].
// - compensation_fields: extra fields HR adds to every entry (text, number,
//   date or choice). Archived (active false) rather than deleted, so old
//   entries keep their values.
// - benefits: the company's catalogue (health, pension, insurance,
//   allowance, other). Archived rather than deleted.
// - user_benefits: who's enrolled in what, with a reference, coverage dates,
//   dependants and notes.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["compensation_fields", "compensations", "benefits", "user_benefits"];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({ type: Sequelize.INTEGER, allowNull, references: { model, key: "id" }, onDelete });

    await queryInterface.createTable("compensation_fields", {
      id,
      company_id: company,
      label: { type: Sequelize.STRING(200), allowNull: false },
      type: { type: Sequelize.ENUM("text", "number", "date", "choice"), allowNull: false },
      options: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      required: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("compensations", {
      id,
      company_id: company,
      user_id: ref("users"),
      effective_date: { type: Sequelize.DATEONLY },
      pay_schedule: { type: Sequelize.ENUM("salary", "hourly"), allowNull: false },
      pay_type: { type: Sequelize.ENUM("full_time", "part_time"), allowNull: false },
      pay_rate: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      currency: { type: Sequelize.STRING(3), allowNull: false },
      pay_per: { type: Sequelize.ENUM("month", "week", "day", "hour"), allowNull: false },
      overtime_status: { type: Sequelize.ENUM("exempt", "non_exempt"), allowNull: false },
      change_reason: { type: Sequelize.ENUM("new_hire", "salary_increment", "promotion", "transition_to_full_time", "other") },
      comment: { type: Sequelize.TEXT },
      custom_values: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      job_application_offer_id: ref("job_application_offers", "SET NULL", true),
      created_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("benefits", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(150), allowNull: false },
      category: { type: Sequelize.ENUM("health", "pension", "insurance", "allowance", "other"), allowNull: false, defaultValue: "other" },
      provider: { type: Sequelize.STRING(150) },
      description: { type: Sequelize.TEXT },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("user_benefits", {
      id,
      company_id: company,
      user_id: ref("users"),
      benefit_id: ref("benefits"),
      reference: { type: Sequelize.STRING(150) },
      coverage_start: { type: Sequelize.DATEONLY },
      coverage_end: { type: Sequelize.DATEONLY },
      dependants: { type: Sequelize.TEXT },
      notes: { type: Sequelize.TEXT },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX compensation_fields_label ON compensation_fields (company_id, lower(label));
      CREATE INDEX compensations_user ON compensations (user_id, effective_date);
      CREATE UNIQUE INDEX benefits_name ON benefits (company_id, lower(name));
      CREATE UNIQUE INDEX user_benefits_one ON user_benefits (user_id, benefit_id);
      CREATE INDEX user_benefits_benefit ON user_benefits (benefit_id);
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_compensation_fields_type";
      DROP TYPE IF EXISTS "enum_compensations_pay_schedule";
      DROP TYPE IF EXISTS "enum_compensations_pay_type";
      DROP TYPE IF EXISTS "enum_compensations_pay_per";
      DROP TYPE IF EXISTS "enum_compensations_overtime_status";
      DROP TYPE IF EXISTS "enum_compensations_change_reason";
      DROP TYPE IF EXISTS "enum_benefits_category";
    `);
  },
};

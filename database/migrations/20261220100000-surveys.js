"use strict";

// Surveys: HR asks everyone (or chosen departments) questions.
//
// - surveys: draft → open → closed. anonymous ones never link answers to
//   people. closes_on closes it in the daily job (after reminding whoever
//   hasn't answered 2 days before).
// - survey_questions: rating (1-5), scale (0-10, for eNPS), single and
//   multiple choice, yes_no and text. Fixed once the survey opens.
// - survey_participants: who has answered (so nobody answers twice), kept
//   apart from the answers so anonymous answers can't be traced.
// - survey_responses: one set of answers: { question id: value }, with the
//   person only when the survey isn't anonymous, and their department then
//   for breakdowns.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["surveys", "survey_questions", "survey_participants", "survey_responses"];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({ type: Sequelize.INTEGER, allowNull, references: { model, key: "id" }, onDelete });

    await queryInterface.createTable("surveys", {
      id,
      company_id: company,
      title: { type: Sequelize.STRING(200), allowNull: false },
      description: { type: Sequelize.TEXT },
      status: { type: Sequelize.ENUM("draft", "open", "closed"), allowNull: false, defaultValue: "draft" },
      anonymous: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      audience: { type: Sequelize.ENUM("everyone", "departments"), allowNull: false, defaultValue: "everyone" },
      department_ids: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      closes_on: { type: Sequelize.DATEONLY },
      opened_at: { type: Sequelize.DATE },
      closed_at: { type: Sequelize.DATE },
      reminded_at: { type: Sequelize.DATE },
      created_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("survey_questions", {
      id,
      company_id: company,
      survey_id: ref("surveys"),
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      type: { type: Sequelize.ENUM("rating", "scale", "single_choice", "multiple_choice", "yes_no", "text"), allowNull: false },
      label: { type: Sequelize.STRING(500), allowNull: false },
      options: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      required: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("survey_participants", {
      id,
      company_id: company,
      survey_id: ref("surveys"),
      user_id: ref("users"),
      responded_at: now,
    });
    await queryInterface.createTable("survey_responses", {
      id,
      company_id: company,
      survey_id: ref("surveys"),
      user_id: ref("users", "SET NULL", true),
      department_id: ref("departments", "SET NULL", true),
      answers: { type: Sequelize.JSONB, allowNull: false, defaultValue: {} },
      createdAt: now,
    });

    await sequelize.query(`
      CREATE INDEX survey_questions_survey ON survey_questions (survey_id, position);
      CREATE UNIQUE INDEX survey_participants_one ON survey_participants (survey_id, user_id);
      CREATE INDEX survey_responses_survey ON survey_responses (survey_id);
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_surveys_status";
      DROP TYPE IF EXISTS "enum_surveys_audience";
      DROP TYPE IF EXISTS "enum_survey_questions_type";
    `);
  },
};

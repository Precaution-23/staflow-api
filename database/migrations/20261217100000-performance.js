"use strict";

// Performance: yearly performance agreements and improvement plans. Built
// like yep-api's EPM (epm_agreements, epm_pips and their settings).
//
// - performance_settings: one row per company. ratings: the scale each
//   objective is rated on, [{ value, label }]. bands: the overall ratings a
//   final score falls into, [{ label, min, max }]. agreement_by, mid_year_by,
//   year_end_by: "MM-DD" deadlines each year, for reminders.
// - company_values: what the company stands for; managers rate each person
//   against them at year end.
// - performance_agreements: one person's agreement for a year with their
//   manager. status draft (the manager is writing it) | sent (waiting for the
//   person to agree) | active (agreed; reviews happen) | completed (both
//   year-end reviews are in). Each review (mid-year, year-end) is submitted
//   by the person and by the manager; *_review_at say when. score: the
//   weighted average of the manager's year-end ratings, and band its overall
//   rating.
// - performance_objectives: the agreement's objectives, with weights adding
//   to 100, progress, and each side's mid-year and year-end ratings.
// - performance_agreement_values: the manager's year-end rating of each
//   company value.
// - improvement_plans: a performance improvement plan (PIP). status draft |
//   sent | active | completed | cancelled. outcome at the end: achieved |
//   not_achieved | extended.
// - improvement_plan_goals: what must improve, how it's supported, what's
//   expected, and what happened.
// - improvement_plan_reviews: the manager's check-ins (initial, mid, final).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = [
  "performance_settings",
  "company_values",
  "performance_agreements",
  "performance_objectives",
  "performance_agreement_values",
  "improvement_plans",
  "improvement_plan_goals",
  "improvement_plan_reviews",
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({ type: Sequelize.INTEGER, allowNull, references: { model, key: "id" }, onDelete });
    const rating = { type: Sequelize.SMALLINT };
    const comment = { type: Sequelize.TEXT };

    await queryInterface.createTable("performance_settings", {
      id,
      company_id: company,
      ratings: { type: Sequelize.JSONB, allowNull: false },
      bands: { type: Sequelize.JSONB, allowNull: false },
      agreement_by: { type: Sequelize.STRING(5) },
      mid_year_by: { type: Sequelize.STRING(5) },
      year_end_by: { type: Sequelize.STRING(5) },
      updated_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("company_values", {
      id,
      company_id: company,
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      name: { type: Sequelize.STRING(100), allowNull: false },
      description: { type: Sequelize.STRING(500) },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("performance_agreements", {
      id,
      company_id: company,
      employee_id: ref("users"),
      manager_id: ref("users", "SET NULL", true),
      period_year: { type: Sequelize.INTEGER, allowNull: false },
      role: { type: Sequelize.STRING(150) },
      status: { type: Sequelize.ENUM("draft", "sent", "active", "completed"), allowNull: false, defaultValue: "draft" },
      sent_at: { type: Sequelize.DATE },
      agreed_at: { type: Sequelize.DATE },
      change_request: comment,
      employee_initial_review_at: { type: Sequelize.DATE },
      manager_initial_review_at: { type: Sequelize.DATE },
      employee_final_review_at: { type: Sequelize.DATE },
      manager_final_review_at: { type: Sequelize.DATE },
      employee_initial_comments: comment,
      manager_initial_comments: comment,
      employee_comments: comment,
      manager_comments: comment,
      development_areas: comment,
      training_recommendations: comment,
      score: { type: Sequelize.FLOAT },
      band: { type: Sequelize.STRING(100) },
      completed_at: { type: Sequelize.DATE },
      created_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("performance_objectives", {
      id,
      company_id: company,
      agreement_id: ref("performance_agreements"),
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      title: { type: Sequelize.STRING(300), allowNull: false },
      description: { type: Sequelize.STRING(3000) },
      weight: { type: Sequelize.FLOAT, allowNull: false },
      progress: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
      employee_initial_rating: rating,
      employee_initial_comments: comment,
      manager_initial_rating: rating,
      manager_initial_comments: comment,
      employee_final_rating: rating,
      employee_final_comments: comment,
      manager_final_rating: rating,
      manager_final_comments: comment,
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("performance_agreement_values", {
      id,
      company_id: company,
      agreement_id: ref("performance_agreements"),
      company_value_id: ref("company_values"),
      rating,
      comments: comment,
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("improvement_plans", {
      id,
      company_id: company,
      employee_id: ref("users"),
      manager_id: ref("users", "SET NULL", true),
      agreement_id: ref("performance_agreements", "SET NULL", true),
      reason: { type: Sequelize.TEXT, allowNull: false },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      end_date: { type: Sequelize.DATEONLY, allowNull: false },
      status: { type: Sequelize.ENUM("draft", "sent", "active", "completed", "cancelled"), allowNull: false, defaultValue: "draft" },
      sent_at: { type: Sequelize.DATE },
      accepted_at: { type: Sequelize.DATE },
      employee_comments: comment,
      outcome: { type: Sequelize.ENUM("achieved", "not_achieved", "extended") },
      outcome_notes: comment,
      completed_at: { type: Sequelize.DATE },
      cancelled_at: { type: Sequelize.DATE },
      created_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("improvement_plan_goals", {
      id,
      company_id: company,
      plan_id: ref("improvement_plans"),
      objective_id: ref("performance_objectives", "SET NULL", true),
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      goal: { type: Sequelize.STRING(500), allowNull: false },
      resources: comment,
      expected_result: comment,
      actual_result: comment,
      progress: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
      last_reviewed_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("improvement_plan_reviews", {
      id,
      company_id: company,
      plan_id: ref("improvement_plans"),
      stage: { type: Sequelize.ENUM("initial", "mid", "final"), allowNull: false },
      notes: { type: Sequelize.TEXT, allowNull: false },
      reviewed_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX performance_settings_company ON performance_settings (company_id);
      CREATE INDEX company_values_company ON company_values (company_id, position);
      CREATE UNIQUE INDEX performance_agreements_one_a_year ON performance_agreements (employee_id, period_year);
      CREATE INDEX performance_agreements_year ON performance_agreements (company_id, period_year, status);
      CREATE INDEX performance_agreements_manager ON performance_agreements (manager_id, period_year);
      CREATE INDEX performance_objectives_agreement ON performance_objectives (agreement_id, position);
      CREATE UNIQUE INDEX performance_agreement_values_one ON performance_agreement_values (agreement_id, company_value_id);
      CREATE INDEX improvement_plans_employee ON improvement_plans (employee_id, status);
      CREATE INDEX improvement_plans_manager ON improvement_plans (manager_id, status);
      CREATE INDEX improvement_plan_goals_plan ON improvement_plan_goals (plan_id, position);
      CREATE UNIQUE INDEX improvement_plan_reviews_stage ON improvement_plan_reviews (plan_id, stage);
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_performance_agreements_status";
      DROP TYPE IF EXISTS "enum_improvement_plans_status";
      DROP TYPE IF EXISTS "enum_improvement_plans_outcome";
      DROP TYPE IF EXISTS "enum_improvement_plan_reviews_stage";
    `);
  },
};

"use strict";

// Onboarding: checklists for new hires.
//
// - onboarding_templates and onboarding_template_tasks: reusable checklists
//   HR keeps in Settings. Each task says who does it (assignee):
//     hire     the new hire
//     manager  their manager for this onboarding
//     hr       whoever started the onboarding
//     person   someone chosen on the task (assignee_user_id)
//   and when it's due: due_days from the start date (negative: before). A
//   task can carry a signing template: starting onboarding sends a copy of
//   it, and the task ticks itself when everyone has signed.
// - onboardings: one new hire's onboarding. status active | completed |
//   cancelled. The template's name is kept in case the template goes.
// - onboarding_tasks: that hire's own copy of the tasks, with the assignee
//   worked out (assignee_user_id) and a real due date. signing_request_id:
//   the document sent for it. overdue_reminded_at: the one automatic email
//   once it's overdue.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["onboarding_templates", "onboarding_template_tasks", "onboardings", "onboarding_tasks"];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model, key: "id" },
      onDelete,
    });
    const assignee = { type: Sequelize.ENUM("hire", "manager", "hr", "person"), allowNull: false, defaultValue: "hr" };
    const taskFields = {
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      title: { type: Sequelize.STRING(200), allowNull: false },
      description: { type: Sequelize.STRING(2000) },
      assignee,
      assignee_user_id: ref("users", "SET NULL", true),
      signing_template_id: ref("signing_requests", "SET NULL", true),
    };

    await queryInterface.createTable("onboarding_templates", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(150), allowNull: false },
      description: { type: Sequelize.STRING(1000) },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("onboarding_template_tasks", {
      id,
      company_id: company,
      template_id: ref("onboarding_templates"),
      ...taskFields,
      due_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("onboardings", {
      id,
      company_id: company,
      user_id: ref("users"),
      template_id: ref("onboarding_templates", "SET NULL", true),
      template_name: { type: Sequelize.STRING(150) },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      manager_id: ref("users", "SET NULL", true),
      started_by: ref("users", "SET NULL", true),
      status: { type: Sequelize.ENUM("active", "completed", "cancelled"), allowNull: false, defaultValue: "active" },
      completed_at: { type: Sequelize.DATE },
      cancelled_at: { type: Sequelize.DATE },
      cancel_reason: { type: Sequelize.STRING(2000) },
      first_day_sent_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("onboarding_tasks", {
      id,
      company_id: company,
      onboarding_id: ref("onboardings"),
      ...taskFields,
      due_date: { type: Sequelize.DATEONLY },
      signing_request_id: ref("signing_requests", "SET NULL", true),
      document_error: { type: Sequelize.STRING(500) },
      done_at: { type: Sequelize.DATE },
      done_by: ref("users", "SET NULL", true),
      overdue_reminded_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE INDEX onboarding_template_tasks_template ON onboarding_template_tasks (template_id, position);
      CREATE INDEX onboardings_user ON onboardings (user_id, status);
      CREATE INDEX onboardings_status ON onboardings (company_id, status, start_date);
      CREATE UNIQUE INDEX onboardings_one_active ON onboardings (user_id) WHERE status = 'active';
      CREATE INDEX onboarding_tasks_onboarding ON onboarding_tasks (onboarding_id, position);
      CREATE INDEX onboarding_tasks_assignee ON onboarding_tasks (assignee_user_id) WHERE done_at IS NULL;
      CREATE INDEX onboarding_tasks_signing ON onboarding_tasks (signing_request_id) WHERE signing_request_id IS NOT NULL;
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_onboarding_template_tasks_assignee";
      DROP TYPE IF EXISTS "enum_onboarding_tasks_assignee";
      DROP TYPE IF EXISTS "enum_onboardings_status";
    `);
  },
};

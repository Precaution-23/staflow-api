"use strict";

// Files attached to performance reviews (src/helpers/performanceAttachments.js):
// evidence the person or their manager adds to a mid-year or year-end
// review, each optionally tagged with the objective it supports, and files
// a manager adds to an improvement plan check-in.
//
// - agreement_id + stage (initial | final) + side (employee | manager): a
//   review's file. objective_id: the objective it supports, if any.
// - plan_id + plan_review_id: an improvement plan check-in's file.
// The file itself is in `files` (area "performance").

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const ref = (model, onDelete = "CASCADE", allowNull = true) => ({ type: Sequelize.INTEGER, allowNull, references: { model, key: "id" }, onDelete });
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    await queryInterface.createTable("performance_attachments", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: ref("companies", "CASCADE", false),
      file_id: ref("files", "CASCADE", false),
      agreement_id: ref("performance_agreements"),
      stage: { type: Sequelize.STRING(10) },
      side: { type: Sequelize.STRING(10) },
      objective_id: ref("performance_objectives", "SET NULL"),
      plan_id: ref("improvement_plans"),
      plan_review_id: ref("improvement_plan_reviews"),
      uploaded_by: ref("users", "SET NULL"),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.sequelize.query(`
      CREATE INDEX performance_attachments_agreement ON performance_attachments (agreement_id, stage, side);
      CREATE INDEX performance_attachments_plan ON performance_attachments (plan_id);
      CREATE UNIQUE INDEX performance_attachments_file ON performance_attachments (file_id);
      ${isolate("performance_attachments")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON performance_attachments TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("performance_attachments");
  },
};

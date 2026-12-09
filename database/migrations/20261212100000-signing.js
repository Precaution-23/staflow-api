"use strict";

// Document signing: PDFs sent to people to fill in and sign.
//
// - signing_requests: one PDF with its signers' parts ("roles") and fields.
//   status:
//     template  a reusable setup; "Use template" copies it into a draft
//     draft     being set up; nothing sent
//     sent      out for signing
//     completed everyone finished; completed_file_id is the finished PDF
//     declined  someone declined (when allowed), which stops it
//     cancelled stopped by whoever can send documents
//   Sending to several people makes one copy each; the copies share
//   batch_id (the id of the draft they came from) and the original file.
//   roles: [{ key, label, kind }], kind employee | manager | hr | other.
//   category_id: where the finished copy goes in each employee's personal
//   documents.
// - signing_signers: who fills in each part of a sent request, and when
//   they were asked, opened it, finished or declined. reminders_sent counts
//   the automatic reminders (3 and 7 days after they were asked).
// - signing_fields: the boxes on the pages and what was entered. Positions
//   are fractions (0–1) of the page as shown, from the top left.
// - user_signatures: someone's saved signature and initials, to reuse.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["signing_requests", "signing_signers", "signing_fields", "user_signatures"];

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
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model, key: "id" },
      onDelete,
    });
    const date = { type: Sequelize.DATE };

    await queryInterface.createTable("signing_requests", {
      id,
      company_id: company,
      status: {
        type: Sequelize.ENUM("template", "draft", "sent", "completed", "declined", "cancelled"),
        allowNull: false,
        defaultValue: "draft",
      },
      title: { type: Sequelize.STRING(200), allowNull: false },
      message: { type: Sequelize.STRING(2000) },
      file_id: ref("files", "RESTRICT"),
      file_sha256: { type: Sequelize.STRING(64), allowNull: false },
      // [{ width, height }] per page, in PDF points, as shown
      pages: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      roles: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      // in_order | any_order; empty until chosen
      signing_order: { type: Sequelize.STRING(20) },
      allow_decline: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      category_id: ref("document_categories", "SET NULL", true),
      due_date: { type: Sequelize.DATEONLY },
      batch_id: { type: Sequelize.INTEGER },
      template_id: ref("signing_requests", "SET NULL", true),
      completed_file_id: ref("files", "SET NULL", true),
      completed_sha256: { type: Sequelize.STRING(64) },
      sent_at: date,
      completed_at: date,
      cancelled_at: date,
      cancel_reason: { type: Sequelize.STRING(2000) },
      created_by: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("signing_signers", {
      id,
      company_id: company,
      request_id: ref("signing_requests"),
      role_key: { type: Sequelize.STRING(40), allowNull: false },
      role_label: { type: Sequelize.STRING(100), allowNull: false },
      sign_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      user_id: ref("users", "SET NULL", true),
      name: { type: Sequelize.STRING(200), allowNull: false },
      email: { type: Sequelize.STRING(255) },
      status: {
        type: Sequelize.ENUM("waiting", "pending", "completed", "declined"),
        allowNull: false,
        defaultValue: "waiting",
      },
      notified_at: date,
      viewed_at: date,
      completed_at: date,
      declined_at: date,
      decline_reason: { type: Sequelize.STRING(2000) },
      ip: { type: Sequelize.STRING(64) },
      user_agent: { type: Sequelize.STRING(500) },
      reminders_sent: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      reminded_at: date,
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("signing_fields", {
      id,
      company_id: company,
      request_id: ref("signing_requests"),
      role_key: { type: Sequelize.STRING(40), allowNull: false },
      type: { type: Sequelize.STRING(20), allowNull: false },
      label: { type: Sequelize.STRING(200) },
      required: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      page: { type: Sequelize.INTEGER, allowNull: false },
      x: { type: Sequelize.FLOAT, allowNull: false },
      y: { type: Sequelize.FLOAT, allowNull: false },
      width: { type: Sequelize.FLOAT, allowNull: false },
      height: { type: Sequelize.FLOAT, allowNull: false },
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      value: { type: Sequelize.TEXT },
      // draw | type, for signatures and initials
      signature_method: { type: Sequelize.STRING(10) },
      filled_at: date,
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("user_signatures", {
      id,
      company_id: company,
      user_id: ref("users"),
      signature: { type: Sequelize.TEXT },
      initials: { type: Sequelize.TEXT },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE INDEX signing_requests_status ON signing_requests (company_id, status);
      CREATE INDEX signing_requests_batch ON signing_requests (batch_id) WHERE batch_id IS NOT NULL;
      CREATE INDEX signing_signers_request ON signing_signers (request_id);
      CREATE INDEX signing_signers_user ON signing_signers (user_id, status);
      CREATE INDEX signing_fields_request ON signing_fields (request_id);
      CREATE UNIQUE INDEX user_signatures_user ON user_signatures (user_id);

      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_signing_requests_status";
      DROP TYPE IF EXISTS "enum_signing_signers_status";
    `);
  },
};

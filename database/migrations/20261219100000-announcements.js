"use strict";

// Announcements: news HR shares with everyone or chosen departments.
//
// - announcements: a draft until published; pinned ones stay at the top of
//   the feed. department_ids are used when audience is "departments" (a
//   department reaches its sub-departments too). send_email emails the
//   audience when it's published.
// - announcement_reads: who has read which, for unread counts and "seen by".

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = ["announcements", "announcement_reads"];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({ type: Sequelize.INTEGER, allowNull, references: { model, key: "id" }, onDelete });

    await queryInterface.createTable("announcements", {
      id,
      company_id: company,
      title: { type: Sequelize.STRING(200), allowNull: false },
      body: { type: Sequelize.TEXT, allowNull: false },
      category: { type: Sequelize.ENUM("news", "policy", "event", "celebration", "alert"), allowNull: false, defaultValue: "news" },
      audience: { type: Sequelize.ENUM("everyone", "departments"), allowNull: false, defaultValue: "everyone" },
      department_ids: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      status: { type: Sequelize.ENUM("draft", "published"), allowNull: false, defaultValue: "draft" },
      pinned: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      send_email: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      published_at: { type: Sequelize.DATE },
      emailed_at: { type: Sequelize.DATE },
      author_id: ref("users", "SET NULL", true),
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.createTable("announcement_reads", {
      id,
      company_id: company,
      announcement_id: ref("announcements"),
      user_id: ref("users"),
      read_at: now,
    });

    await sequelize.query(`
      CREATE INDEX announcements_feed ON announcements (company_id, status, pinned, published_at);
      CREATE UNIQUE INDEX announcement_reads_one ON announcement_reads (announcement_id, user_id);
      CREATE INDEX announcement_reads_user ON announcement_reads (user_id);
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_announcements_category";
      DROP TYPE IF EXISTS "enum_announcements_audience";
      DROP TYPE IF EXISTS "enum_announcements_status";
    `);
  },
};

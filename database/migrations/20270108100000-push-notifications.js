"use strict";

// Phone and browser notifications (src/helpers/push.js).
//
// - push_subscriptions: one row per browser or installed app where a person
//   turned notifications on. endpoint is the private address Google, Apple,
//   Mozilla or Microsoft gave that browser; p256dh and auth encrypt what's
//   sent there, so the service passing it on can't read it.
// - users.push_muted: the kinds of notification they turned off.
// - announcements.pushed_at: when it was sent to phones, so publishing it
//   again doesn't send it twice.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const ref = (model) => ({ type: Sequelize.INTEGER, allowNull: false, references: { model, key: "id" }, onDelete: "CASCADE" });
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };

    await queryInterface.createTable("push_subscriptions", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: ref("companies"),
      user_id: ref("users"),
      endpoint: { type: Sequelize.STRING(1000), allowNull: false },
      p256dh: { type: Sequelize.STRING(200), allowNull: false },
      auth: { type: Sequelize.STRING(100), allowNull: false },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addColumn("users", "push_muted", { type: Sequelize.JSONB, allowNull: false, defaultValue: [] });
    await queryInterface.addColumn("announcements", "pushed_at", { type: Sequelize.DATE });
    await queryInterface.sequelize.query(`
      -- Already published: nobody is told about them now
      UPDATE announcements SET pushed_at = published_at WHERE published_at IS NOT NULL;
      CREATE UNIQUE INDEX push_subscriptions_endpoint ON push_subscriptions (company_id, endpoint);
      CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
      ${isolate("push_subscriptions")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscriptions TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("push_subscriptions");
    await queryInterface.removeColumn("users", "push_muted");
    await queryInterface.removeColumn("announcements", "pushed_at");
  },
};

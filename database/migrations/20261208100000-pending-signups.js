"use strict";

// Sign-ups waiting for their email link to be clicked. The sign-up form
// always answers "check your inbox", so it never reveals who has an
// account; the company is only created from the link (finishSignUp).
// There's no company yet, so no company_id: the app reaches rows only by
// the hash of the token in the link (or an email, to replace an old one).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    await queryInterface.createTable("pending_signups", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      email: { type: Sequelize.STRING(254), allowNull: false },
      token_hash: { type: Sequelize.STRING(64), allowNull: false, unique: true },
      company_name: { type: Sequelize.STRING(120), allowNull: false },
      first_name: { type: Sequelize.STRING(80), allowNull: false },
      last_name: { type: Sequelize.STRING(80), allowNull: false },
      // Already hashed: the plain password is never stored
      password_hash: { type: Sequelize.STRING(100), allowNull: false },
      brand_color: { type: Sequelize.STRING(7), allowNull: false },
      brand_color_dark: { type: Sequelize.STRING(7), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addIndex("pending_signups", ["email"]);
    await queryInterface.sequelize.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON pending_signups TO ${APP_ROLE};
       GRANT USAGE, SELECT ON SEQUENCE pending_signups_id_seq TO ${APP_ROLE};`,
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable("pending_signups");
  },
};

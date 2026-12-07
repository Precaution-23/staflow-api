"use strict";

// One-time and session tokens, by kind:
// - invite: HR invited someone; they set a password with it
// - verify_email: confirms an owner's email after sign-up
// - reset_password: from "Forgot password"
// - refresh: keeps someone signed in; replaced each time it's used, and a
//   reused one ends its whole family (someone copied it)
// Only a SHA-256 hash of each token is stored.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };

    await queryInterface.createTable("auth_tokens", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "companies", key: "id" },
        onDelete: "CASCADE",
      },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      kind: {
        type: Sequelize.ENUM("invite", "verify_email", "reset_password", "refresh"),
        allowNull: false,
      },
      token_hash: { type: Sequelize.STRING(64), allowNull: false, unique: true },
      // Refresh tokens: every token from one sign-in shares a family
      family: { type: Sequelize.UUID },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used_at: { type: Sequelize.DATE },
      created_by: { type: Sequelize.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" },
      // Where a refresh token was issued (shown on "Where you're signed in" later)
      user_agent: { type: Sequelize.STRING(500) },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addIndex("auth_tokens", ["company_id", "user_id", "kind"]);
    await queryInterface.addIndex("auth_tokens", ["family"]);

    await sequelize.query(`
      ${isolate("auth_tokens")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON auth_tokens TO ${APP_ROLE};

      -- The company a token belongs to, so the rest can run as that company
      CREATE FUNCTION staflow_token_company(p_hash text)
        RETURNS integer
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT company_id FROM auth_tokens WHERE token_hash = p_hash $$;
      REVOKE ALL ON FUNCTION staflow_token_company(text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_token_company(text) TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DROP FUNCTION IF EXISTS staflow_token_company(text)");
    await queryInterface.dropTable("auth_tokens");
    await queryInterface.sequelize.query("DROP TYPE IF EXISTS enum_auth_tokens_kind");
  },
};

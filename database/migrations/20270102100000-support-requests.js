"use strict";

// Support requests: anyone signed in tells the StaFlow team about a problem,
// asks for a feature, asks a question or raises a billing matter, from the
// help button on every page.
//
// - support_requests: one per request, in the company's rows (RLS). The
//   team only changes its status (and keeps a private note); there's no
//   back and forth in StaFlow. Numbers (SR-0001) run across companies.
// - staflow_support_requests() lists them across companies for the admin
//   portal. SECURITY DEFINER and only reads; changes run as the company.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };

    await sequelize.query("CREATE SEQUENCE support_request_numbers START 1");
    await queryInterface.createTable("support_requests", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" },
      number: { type: Sequelize.INTEGER, allowNull: false, unique: true },
      user_id: { type: Sequelize.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" },
      requester_name: { type: Sequelize.STRING(200), allowNull: false },
      requester_email: { type: Sequelize.STRING(254), allowNull: false },
      kind: { type: Sequelize.ENUM("problem", "feature", "question", "billing"), allowNull: false },
      impact: { type: Sequelize.ENUM("blocking", "slow", "minor") },
      subject: { type: Sequelize.STRING(150), allowNull: false },
      details: { type: Sequelize.TEXT, allowNull: false },
      page: { type: Sequelize.STRING(500) },
      device: { type: Sequelize.STRING(300) },
      file_ids: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      status: {
        type: Sequelize.ENUM("new", "in_progress", "waiting", "done", "wont_do"),
        allowNull: false,
        defaultValue: "new",
      },
      status_changed_at: { type: Sequelize.DATE },
      admin_note: { type: Sequelize.STRING(1000) },
      admin_name: { type: Sequelize.STRING(120) },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE INDEX support_requests_company ON support_requests (company_id, "createdAt" DESC);
      CREATE INDEX support_requests_open ON support_requests (status) WHERE status IN ('new', 'in_progress', 'waiting');
      ${isolate("support_requests")}
      GRANT SELECT, INSERT, UPDATE ON support_requests TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};

      CREATE FUNCTION staflow_support_requests(p_id integer)
        RETURNS TABLE (
          id integer, company_id integer, company_name varchar, company_slug varchar, company_plan text,
          number integer, requester_name varchar, requester_email varchar, kind text, impact text,
          subject varchar, details text, page varchar, device varchar, file_ids jsonb, status text,
          status_changed_at timestamptz, admin_note varchar, admin_name varchar, created_at timestamptz
        )
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT r.id, r.company_id, c.name, c.slug, c.plan::text, r.number, r.requester_name, r.requester_email,
                 r.kind::text, r.impact::text, r.subject, r.details, r.page, r.device, r.file_ids, r.status::text,
                 r.status_changed_at, r.admin_note, r.admin_name, r."createdAt"
          FROM support_requests r JOIN companies c ON c.id = r.company_id
          WHERE p_id IS NULL OR r.id = p_id
          ORDER BY r."createdAt" DESC
          LIMIT 1000
        $$;
      REVOKE ALL ON FUNCTION staflow_support_requests(integer) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_support_requests(integer) TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query("DROP FUNCTION IF EXISTS staflow_support_requests(integer);");
    await queryInterface.dropTable("support_requests");
    await sequelize.query(`
      DROP SEQUENCE IF EXISTS support_request_numbers;
      DROP TYPE IF EXISTS "enum_support_requests_kind";
      DROP TYPE IF EXISTS "enum_support_requests_impact";
      DROP TYPE IF EXISTS "enum_support_requests_status";
    `);
  },
};

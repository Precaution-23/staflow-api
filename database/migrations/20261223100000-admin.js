"use strict";

// The StaFlow team's admin portal.
//
// - platform_admins: the StaFlow team's own accounts. They belong to no
//   company and sign in at /admin with their own tokens (audience
//   "staflow-admin"), which company sign-ins can never be used as.
// - plan_requests: a company asking to change plan (kind "request"), and
//   every change the team makes (kind "change"), so each company's plan has
//   a history. Pending requests are what the portal's inbox shows.
// - staflow_plan_companies() gains created_at; staflow_plan_requests()
//   lists requests across companies for the portal. Both are SECURITY
//   DEFINER and only read; changes run as the company (RLS applies).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };

    await queryInterface.createTable("platform_admins", {
      id,
      email: { type: Sequelize.STRING(254), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(120), allowNull: false },
      password_hash: { type: Sequelize.STRING(100), allowNull: false },
      disabled_at: { type: Sequelize.DATE },
      last_signed_in_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("plan_requests", {
      id,
      company_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" },
      kind: { type: Sequelize.ENUM("request", "change"), allowNull: false, defaultValue: "request" },
      from_plan: { type: Sequelize.STRING(20), allowNull: false },
      to_plan: { type: Sequelize.STRING(20), allowNull: false },
      status: { type: Sequelize.ENUM("pending", "approved", "declined", "replaced"), allowNull: false, defaultValue: "pending" },
      requested_by_user_id: { type: Sequelize.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" },
      requester_name: { type: Sequelize.STRING(200) },
      requester_email: { type: Sequelize.STRING(254) },
      admin_id: { type: Sequelize.INTEGER, references: { model: "platform_admins", key: "id" }, onDelete: "SET NULL" },
      admin_name: { type: Sequelize.STRING(120) },
      free_until: { type: Sequelize.DATEONLY },
      note: { type: Sequelize.STRING(1000) },
      decided_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE INDEX plan_requests_company ON plan_requests (company_id, "createdAt" DESC);
      CREATE INDEX plan_requests_pending ON plan_requests (status) WHERE status = 'pending';
      ${isolate("plan_requests")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON plan_requests TO ${APP_ROLE};
      GRANT SELECT, INSERT, UPDATE ON platform_admins TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};

      DROP FUNCTION staflow_plan_companies();
      CREATE FUNCTION staflow_plan_companies()
        RETURNS TABLE (
          id integer, name varchar, slug varchar, status text, plan text, trial_ends_at timestamptz,
          free_until date, requested_plan varchar, plan_requested_at timestamptz, active_people bigint,
          created_at timestamptz
        )
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT c.id, c.name, c.slug, c.status::text, c.plan::text, c.trial_ends_at, c.free_until,
                 c.requested_plan, c.plan_requested_at,
                 (SELECT count(*) FROM users u WHERE u.company_id = c.id AND u.status = 'active'),
                 c."createdAt"
          FROM companies c ORDER BY c.name
        $$;
      REVOKE ALL ON FUNCTION staflow_plan_companies() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_plan_companies() TO ${APP_ROLE};

      CREATE FUNCTION staflow_plan_requests(p_pending_only boolean, p_company_id integer)
        RETURNS TABLE (
          id integer, company_id integer, company_name varchar, company_slug varchar, kind text,
          from_plan varchar, to_plan varchar, status text, requester_name varchar, requester_email varchar,
          admin_name varchar, free_until date, note varchar, decided_at timestamptz, created_at timestamptz
        )
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT r.id, r.company_id, c.name, c.slug, r.kind::text, r.from_plan, r.to_plan, r.status::text,
                 r.requester_name, r.requester_email, r.admin_name, r.free_until, r.note, r.decided_at, r."createdAt"
          FROM plan_requests r JOIN companies c ON c.id = r.company_id
          WHERE (NOT p_pending_only OR r.status = 'pending')
            AND (p_company_id IS NULL OR r.company_id = p_company_id)
          ORDER BY r."createdAt" DESC
          LIMIT 500
        $$;
      REVOKE ALL ON FUNCTION staflow_plan_requests(boolean, integer) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_plan_requests(boolean, integer) TO ${APP_ROLE};
    `);

    // Requests made before this table existed
    await sequelize.query(`
      INSERT INTO plan_requests (company_id, kind, from_plan, to_plan, status, "createdAt", "updatedAt")
      SELECT id, 'request', plan::text, requested_plan, 'pending', coalesce(plan_requested_at, now()), now()
      FROM companies WHERE requested_plan IS NOT NULL
    `);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query("DROP FUNCTION IF EXISTS staflow_plan_requests(boolean, integer);");
    await queryInterface.dropTable("plan_requests");
    await queryInterface.dropTable("platform_admins");
    await sequelize.query('DROP TYPE IF EXISTS "enum_plan_requests_kind"; DROP TYPE IF EXISTS "enum_plan_requests_status";');
  },
};

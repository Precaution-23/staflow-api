"use strict";

// Company addresses: each company works at <slug>.staflow.app.
//
// - Companies can't change their address themselves. The owner asks
//   (requested_slug and the rest below) and the StaFlow team decides in the
//   admin portal. Old addresses keep forwarding (company_old_slugs) and are
//   never given to another company.
// - auth_tokens gains "handoff": a one-time code, good for two minutes,
//   that moves a sign-in from one address to another (each address keeps
//   its own browser storage).
// - staflow_plan_companies() gains the address request for the portal.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE } = require("../rls");

const COMPANIES_WITH = (extra) => `
  CREATE FUNCTION staflow_plan_companies()
    RETURNS TABLE (
      id integer, name varchar, slug varchar, status text, plan text, trial_ends_at timestamptz,
      free_until date, requested_plan varchar, plan_requested_at timestamptz, active_people bigint,
      created_at timestamptz${extra ? `,
      requested_slug varchar, slug_requested_at timestamptz, slug_request_reason varchar, slug_requested_by varchar` : ""}
    )
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
    AS $$
      SELECT c.id, c.name, c.slug, c.status::text, c.plan::text, c.trial_ends_at, c.free_until,
             c.requested_plan, c.plan_requested_at,
             (SELECT count(*) FROM users u WHERE u.company_id = c.id AND u.status = 'active'),
             c."createdAt"${extra ? `,
             c.requested_slug, c.slug_requested_at, c.slug_request_reason, c.slug_requested_by` : ""}
      FROM companies c ORDER BY c.name
    $$;
  REVOKE ALL ON FUNCTION staflow_plan_companies() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION staflow_plan_companies() TO ${APP_ROLE};
`;

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    await queryInterface.addColumn("companies", "requested_slug", { type: Sequelize.STRING(50) });
    await queryInterface.addColumn("companies", "slug_requested_at", { type: Sequelize.DATE });
    await queryInterface.addColumn("companies", "slug_request_reason", { type: Sequelize.STRING(300) });
    await queryInterface.addColumn("companies", "slug_requested_by", { type: Sequelize.STRING(300) });
    await queryInterface.addColumn("companies", "slug_requested_by_user_id", { type: Sequelize.INTEGER });
    await sequelize.query(`ALTER TYPE "enum_auth_tokens_kind" ADD VALUE IF NOT EXISTS 'handoff'`);
    await sequelize.query(`DROP FUNCTION staflow_plan_companies(); ${COMPANIES_WITH(true)}`);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query(`DROP FUNCTION staflow_plan_companies(); ${COMPANIES_WITH(false)}`);
    await sequelize.query(`DELETE FROM auth_tokens WHERE kind = 'handoff'`);
    for (const c of ["requested_slug", "slug_requested_at", "slug_request_reason", "slug_requested_by", "slug_requested_by_user_id"]) {
      await queryInterface.removeColumn("companies", c);
    }
    // Postgres can't drop one value from an enum; "handoff" stays unused
  },
};

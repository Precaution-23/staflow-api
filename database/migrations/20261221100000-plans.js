"use strict";

// Plans: each company has one (starter, growth or complete), which decides
// the modules it can use (src/helpers/plans.js). A new company's trial
// gives it Complete until trial_ends_at; then its plan applies.
//
// - companies.plan: what it pays for. Companies already here get Complete,
//   so nothing they use disappears.
// - companies.free_until: a pilot's free months.
// - companies.requested_plan / plan_requested_at: a change the company
//   asked the StaFlow team for, until the team makes it.
// - staflow_plan_companies(): every company with its plan and active
//   people, for the StaFlow team's billing (scripts/plans.js).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    await queryInterface.addColumn("companies", "plan", {
      type: Sequelize.ENUM("starter", "growth", "complete"),
      allowNull: false,
      defaultValue: "starter",
    });
    await queryInterface.addColumn("companies", "free_until", { type: Sequelize.DATEONLY });
    await queryInterface.addColumn("companies", "requested_plan", { type: Sequelize.STRING(20) });
    await queryInterface.addColumn("companies", "plan_requested_at", { type: Sequelize.DATE });

    await sequelize.query(`
      UPDATE companies SET plan = 'complete';

      CREATE FUNCTION staflow_plan_companies()
        RETURNS TABLE (
          id integer, name varchar, slug varchar, status text, plan text, trial_ends_at timestamptz,
          free_until date, requested_plan varchar, plan_requested_at timestamptz, active_people bigint
        )
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT c.id, c.name, c.slug, c.status::text, c.plan::text, c.trial_ends_at, c.free_until,
                 c.requested_plan, c.plan_requested_at,
                 (SELECT count(*) FROM users u WHERE u.company_id = c.id AND u.status = 'active')
          FROM companies c ORDER BY c.name
        $$;
      REVOKE ALL ON FUNCTION staflow_plan_companies() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_plan_companies() TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DROP FUNCTION IF EXISTS staflow_plan_companies();");
    for (const c of ["plan", "free_until", "requested_plan", "plan_requested_at"]) {
      await queryInterface.removeColumn("companies", c);
    }
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_companies_plan";');
  },
};

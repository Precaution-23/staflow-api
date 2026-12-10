"use strict";

// Offboarding: checklists for people leaving, built on the onboarding
// tables (see the onboarding migration).
//
// - kind, on onboarding_templates and onboardings: onboarding | offboarding.
//   For offboarding, start_date is the person's last day, a task's due_days
//   count from it, and assignee "hire" is the person leaving.
// - leave_reason: why they're leaving (resignation | termination | retirement
//   | contract_end | other).
// - disable_account: turn their StaFlow account off after their last day.
//   account_disabled_at: when that happened.
// - One onboarding and one offboarding at most going on per person at once.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });

module.exports = {
  async up(queryInterface, Sequelize) {
    const kind = { type: Sequelize.ENUM("onboarding", "offboarding"), allowNull: false, defaultValue: "onboarding" };
    await queryInterface.addColumn("onboarding_templates", "kind", kind);
    await queryInterface.addColumn("onboardings", "kind", kind);
    await queryInterface.addColumn("onboardings", "leave_reason", { type: Sequelize.STRING(30) });
    await queryInterface.addColumn("onboardings", "disable_account", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    await queryInterface.addColumn("onboardings", "account_disabled_at", { type: Sequelize.DATE });
    await queryInterface.sequelize.query(`
      DROP INDEX onboardings_one_active;
      CREATE UNIQUE INDEX onboardings_one_active ON onboardings (user_id, kind) WHERE status = 'active';
      DROP INDEX onboardings_status;
      CREATE INDEX onboardings_status ON onboardings (company_id, kind, status, start_date);
      CREATE INDEX onboarding_templates_kind ON onboarding_templates (company_id, kind);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP INDEX onboarding_templates_kind;
      DROP INDEX onboardings_status;
      CREATE INDEX onboardings_status ON onboardings (company_id, status, start_date);
      DROP INDEX onboardings_one_active;
      CREATE UNIQUE INDEX onboardings_one_active ON onboardings (user_id) WHERE status = 'active';
    `);
    for (const c of ["account_disabled_at", "disable_account", "leave_reason", "kind"]) await queryInterface.removeColumn("onboardings", c);
    await queryInterface.removeColumn("onboarding_templates", "kind");
    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS "enum_onboardings_kind";
      DROP TYPE IF EXISTS "enum_onboarding_templates_kind";
    `);
  },
};

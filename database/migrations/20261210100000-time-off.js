"use strict";

// Time off (ported from yep-api, one copy per company):
// - time_off_settings: one row per company: the working week, how the
//   leave year runs (each person's start-date anniversary, or the calendar
//   year) and whether HR confirms after the manager (two steps)
// - time_off_types: leave types and their rules
// - public_holidays: a repeating holiday is stored once and applies every
//   year from its date's year; one-offs are on their date only
// - time_off_requests: approver_id is who decides now; null means the HR
//   queue (anyone with timeoff.approve_all). With two steps, the manager's
//   approval is kept in manager_* and the request moves to the HR queue.
// - time_off_adjustments: days HR added (or took away) for one person,
//   type and leave year, each with a reason; there can be many
// Every company gets Annual and Sick, and Ghana companies Ghana's
// fixed-date holidays (src/helpers/timeOffDefaults.js).

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");
const { TYPES, HOLIDAYS } = require("../../src/helpers/timeOffDefaults");

const TABLES = ["time_off_settings", "time_off_types", "public_holidays", "time_off_requests", "time_off_adjustments"];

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
    const user = (allowNull = true) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model: "users", key: "id" },
      onDelete: allowNull ? "SET NULL" : "CASCADE",
    });
    const days = (allowNull = true) => ({ type: Sequelize.DECIMAL(5, 1), allowNull });
    const flag = (defaultValue) => ({ type: Sequelize.BOOLEAN, allowNull: false, defaultValue });

    await queryInterface.createTable("time_off_settings", {
      id,
      company_id: { ...company, unique: true },
      // ISO weekdays: 1 Monday … 7 Sunday
      working_days: { type: Sequelize.ARRAY(Sequelize.SMALLINT), allowNull: false, defaultValue: [1, 2, 3, 4, 5] },
      leave_year: { type: Sequelize.ENUM("anniversary", "calendar"), allowNull: false, defaultValue: "anniversary" },
      two_step: flag(false),
      updated_by: user(),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("time_off_types", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(60), allowNull: false },
      description: { type: Sequelize.STRING(500) },
      color: { type: Sequelize.STRING(7), allowNull: false, defaultValue: "#7367F0" },
      day_count: { type: Sequelize.ENUM("working", "calendar"), allowNull: false, defaultValue: "working" },
      // Null: no yearly allowance (only the days taken are counted)
      days_per_year: days(),
      requires_approval: flag(true),
      // Null: never; 0: always
      document_after_days: days(),
      min_notice_days: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
      max_days_per_request: days(),
      allow_backdate: flag(false),
      allow_half_day: flag(true),
      remind_unused: flag(false),
      active: flag(true),
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("public_holidays", {
      id,
      company_id: company,
      date: { type: Sequelize.DATEONLY, allowNull: false },
      name: { type: Sequelize.STRING(100), allowNull: false },
      recurring: flag(true),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("time_off_requests", {
      id,
      company_id: company,
      user_id: user(false),
      type_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "time_off_types", key: "id" },
        onDelete: "RESTRICT",
      },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      end_date: { type: Sequelize.DATEONLY, allowNull: false },
      // Starts at midday / ends at midday
      start_half_day: flag(false),
      end_half_day: flag(false),
      days: days(false),
      reason: { type: Sequelize.STRING(1000) },
      document_file_id: {
        type: Sequelize.INTEGER,
        references: { model: "files", key: "id" },
        onDelete: "SET NULL",
      },
      status: {
        type: Sequelize.ENUM("pending", "approved", "declined", "withdrawn", "cancelled"),
        allowNull: false,
        defaultValue: "pending",
      },
      approver_id: user(),
      // Two steps: the manager's approval before HR confirms
      manager_approved_by: user(),
      manager_approved_at: { type: Sequelize.DATE },
      manager_note: { type: Sequelize.STRING(1000) },
      decided_by: user(),
      decided_at: { type: Sequelize.DATE },
      decision_note: { type: Sequelize.STRING(1000) },
      cancelled_by: user(),
      cancelled_at: { type: Sequelize.DATE },
      created_by: user(),
      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("time_off_adjustments", {
      id,
      company_id: company,
      user_id: user(false),
      type_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "time_off_types", key: "id" },
        onDelete: "CASCADE",
      },
      // The first day of the leave year it counts in
      year_start: { type: Sequelize.DATEONLY, allowNull: false },
      // Negative takes days away
      days: days(false),
      reason: { type: Sequelize.STRING(500), allowNull: false },
      created_by: user(),
      createdAt: now,
      updatedAt: now,
    });

    await sequelize.query(`
      CREATE UNIQUE INDEX time_off_types_name_unique ON time_off_types (company_id, lower(name));
      CREATE INDEX public_holidays_company_date ON public_holidays (company_id, date);
      CREATE INDEX time_off_requests_user ON time_off_requests (user_id, start_date);
      CREATE INDEX time_off_requests_dates ON time_off_requests (company_id, start_date, end_date) WHERE status IN ('pending', 'approved');
      CREATE INDEX time_off_requests_approver ON time_off_requests (approver_id) WHERE status = 'pending';
      CREATE INDEX time_off_adjustments_user ON time_off_adjustments (user_id, year_start);

      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};

      -- Scheduled jobs go through every company, each in its own time zone
      CREATE FUNCTION staflow_job_companies()
        RETURNS TABLE (id integer, timezone varchar)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT id, timezone FROM companies WHERE status <> 'suspended' ORDER BY id $$;
      REVOKE ALL ON FUNCTION staflow_job_companies() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_job_companies() TO ${APP_ROLE};
    `);

    // Companies that already exist get the same start as new ones
    const [companies] = await sequelize.query("SELECT id, country FROM companies");
    for (const c of companies) {
      await queryInterface.bulkInsert("time_off_settings", [{ company_id: c.id }]);
      await queryInterface.bulkInsert(
        "time_off_types",
        TYPES.map((t, position) => ({ ...t, company_id: c.id, position })),
      );
      const holidays = HOLIDAYS[c.country] ?? [];
      if (holidays.length) {
        await queryInterface.bulkInsert(
          "public_holidays",
          holidays.map(([date, name]) => ({ company_id: c.id, date, name, recurring: true })),
        );
      }
    }
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DROP FUNCTION IF EXISTS staflow_job_companies()");
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    for (const type of [
      "enum_time_off_settings_leave_year",
      "enum_time_off_types_day_count",
      "enum_time_off_requests_status",
    ]) {
      await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "${type}"`);
    }
  },
};

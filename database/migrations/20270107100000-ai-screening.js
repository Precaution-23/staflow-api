"use strict";

// AI screening (src/helpers/aiScreening.js): Claude reads each candidate's
// CV against the job's requirements and gives a match score with the
// evidence. It only helps HR order the list; it never moves or rejects
// anyone.
//
// - companies.ai_screening_*: the company turns it on (off until then) and
//   who agreed to the terms, and when. ai_screening_monthly_limit: the
//   StaFlow team's override of the monthly allowance.
// - job_vacancies.screening_requirements: [{ text, must_have }], what each
//   CV is checked for. HR writes them, or the first check writes them from
//   the job description (screening_requirements_by_ai) so every candidate
//   for the job is checked against the same list.
// - job_application_screenings: one row per check. The newest is shown.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const ref = (model, onDelete = "CASCADE", allowNull = true) => ({ type: Sequelize.INTEGER, allowNull, references: { model, key: "id" }, onDelete });
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };

    await queryInterface.addColumn("companies", "ai_screening_enabled", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    await queryInterface.addColumn("companies", "ai_screening_consent_at", { type: Sequelize.DATE });
    await queryInterface.addColumn("companies", "ai_screening_consent_by", ref("users", "SET NULL"));
    await queryInterface.addColumn("companies", "ai_screening_monthly_limit", { type: Sequelize.INTEGER });
    await queryInterface.addColumn("job_vacancies", "screening_requirements", { type: Sequelize.JSONB, allowNull: false, defaultValue: [] });
    await queryInterface.addColumn("job_vacancies", "screening_requirements_by_ai", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });

    await queryInterface.createTable("job_application_screenings", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: ref("companies", "CASCADE", false),
      job_application_id: ref("job_applications", "CASCADE", false),
      // running | done | failed | paused (the month's allowance was used up)
      status: { type: Sequelize.STRING(10), allowNull: false, defaultValue: "running" },
      score: { type: Sequelize.SMALLINT },
      summary: { type: Sequelize.TEXT },
      requirements: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      strengths: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      gaps: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      cv_readable: { type: Sequelize.BOOLEAN },
      model: { type: Sequelize.STRING(60) },
      input_tokens: { type: Sequelize.INTEGER },
      output_tokens: { type: Sequelize.INTEGER },
      error: { type: Sequelize.STRING(500) },
      requested_by: ref("users", "SET NULL"),
      finished_at: { type: Sequelize.DATE },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.sequelize.query(`
      CREATE INDEX job_application_screenings_application ON job_application_screenings (job_application_id, id DESC);
      CREATE INDEX job_application_screenings_month ON job_application_screenings (company_id, "createdAt");
      ${isolate("job_application_screenings")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON job_application_screenings TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("job_application_screenings");
    await queryInterface.removeColumn("job_vacancies", "screening_requirements");
    await queryInterface.removeColumn("job_vacancies", "screening_requirements_by_ai");
    for (const c of ["ai_screening_enabled", "ai_screening_consent_at", "ai_screening_consent_by", "ai_screening_monthly_limit"]) {
      await queryInterface.removeColumn("companies", c);
    }
  },
};

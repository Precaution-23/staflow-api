"use strict";

// Hiring, as in yep-api: job openings, a public careers page, candidates,
// interviews, evaluations and offers.
//
// - job_vacancies: a job opening. status draft | published | closed; open on
//   the careers page while published and not past closing_date. slug: its
//   public link (/careers/<slug>), unique across StaFlow. panel_member_ids:
//   the people who interview for it, who see its candidates while they're
//   shortlisted, interviewing or offered.
// - job_vacancy_questions: HR's extra questions on the apply form. Removed
//   questions that have answers are archived, not deleted.
// - job_vacancy_panel_notices: each time HR tells the panel about an
//   interview session.
// - job_applications: a candidate for one opening, with their CV (and cover
//   letter) as files. stage submitted → screening → shortlisted →
//   interviewing → offered → hired, or rejected | withdrawn | on_hold. One
//   per email per opening. open_to_other_roles: they agreed to be considered
//   for other jobs; source_application_id: the application this was copied
//   from.
// - job_application_answers: their answers, with a copy of each question.
// - job_application_notes, job_application_stage_history.
// - job_application_interviews: scheduled | completed | cancelled.
// - evaluation_forms and evaluation_form_criteria: weighted criteria (adding
//   up to 100) that interviewers score 1–5. One default per company.
// - job_application_evaluations: one per interviewer per interview, with a
//   copy of the form's criteria and their scores.
// - job_application_offers: draft | sent | accepted | declined | withdrawn,
//   with the offer letter as a file.
// - onboardings.job_application_id: the hire an onboarding started from.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

const TABLES = [
  "evaluation_forms",
  "evaluation_form_criteria",
  "job_vacancies",
  "job_vacancy_questions",
  "job_vacancy_panel_notices",
  "job_applications",
  "job_application_answers",
  "job_application_notes",
  "job_application_stage_history",
  "job_application_interviews",
  "job_application_evaluations",
  "job_application_offers",
];

// The default form, from yep's HR evaluation sheet
const DEFAULT_FORM = {
  name: "Standard interview evaluation",
  description: "Personality, knowledge and skills, and cultural fit",
  criteria: [
    {
      title: "Personality competency",
      guidance: "Consider the candidate's personality, professional appearance, confidence, attitude, etc.",
      weight: 20,
    },
    {
      title: "Knowledge, skills & relevant qualification",
      guidance: "Knowledge of the role and ability to perform based on education and hands-on experience.",
      weight: 70,
    },
    { title: "Adaptability & cultural fit", guidance: "Consider the candidate's ability to align with the company's values.", weight: 10 },
  ],
};

module.exports = {
  DEFAULT_FORM,

  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };
    const id = { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true };
    const company = { type: Sequelize.INTEGER, allowNull: false, references: { model: "companies", key: "id" }, onDelete: "CASCADE" };
    const ref = (model, onDelete = "CASCADE", allowNull = false) => ({
      type: Sequelize.INTEGER,
      allowNull,
      references: { model, key: "id" },
      onDelete,
    });
    const user = (allowNull = true) => ref("users", "SET NULL", allowNull);
    const ids = { type: Sequelize.ARRAY(Sequelize.INTEGER), allowNull: false, defaultValue: [] };
    const text = { type: Sequelize.TEXT };
    const stamps = { createdAt: now, updatedAt: now };

    await queryInterface.createTable("evaluation_forms", {
      id,
      company_id: company,
      name: { type: Sequelize.STRING(120), allowNull: false },
      description: text,
      is_default: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      archived_at: { type: Sequelize.DATE },
      created_by: user(),
      ...stamps,
    });
    await queryInterface.createTable("evaluation_form_criteria", {
      id,
      company_id: company,
      evaluation_form_id: ref("evaluation_forms"),
      title: { type: Sequelize.STRING(200), allowNull: false },
      guidance: text,
      weight: { type: Sequelize.INTEGER, allowNull: false },
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      ...stamps,
    });

    await queryInterface.createTable("job_vacancies", {
      id,
      company_id: company,
      title: { type: Sequelize.STRING(255), allowNull: false },
      slug: { type: Sequelize.STRING(80), allowNull: false },
      department_id: ref("departments", "SET NULL", true),
      hiring_manager_id: user(),
      created_by: user(),
      employment_type: {
        type: Sequelize.ENUM("full_time", "part_time", "contract", "internship", "temporary"),
        allowNull: false,
        defaultValue: "full_time",
      },
      workplace_type: { type: Sequelize.ENUM("on_site", "hybrid", "remote"), allowNull: false, defaultValue: "on_site" },
      location: { type: Sequelize.STRING(255) },
      summary: text,
      description: text,
      responsibilities: text,
      benefits: text,
      openings: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      salary_min: { type: Sequelize.DECIMAL(12, 2) },
      salary_max: { type: Sequelize.DECIMAL(12, 2) },
      salary_currency: { type: Sequelize.STRING(3), allowNull: false, defaultValue: "GHS" },
      show_salary: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      closing_date: { type: Sequelize.DATEONLY },
      status: { type: Sequelize.ENUM("draft", "published", "closed"), allowNull: false, defaultValue: "draft" },
      published_at: { type: Sequelize.DATE },
      closed_at: { type: Sequelize.DATE },
      panel_member_ids: ids,
      evaluation_form_id: ref("evaluation_forms", "SET NULL", true),
      ...stamps,
    });
    await queryInterface.createTable("job_vacancy_questions", {
      id,
      company_id: company,
      job_vacancy_id: ref("job_vacancies"),
      label: { type: Sequelize.STRING(500), allowNull: false },
      help_text: text,
      // short_text | long_text | yes_no | single_choice | multiple_choice | number | date
      type: { type: Sequelize.STRING(20), allowNull: false },
      options: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
      required: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      archived_at: { type: Sequelize.DATE },
      ...stamps,
    });
    await queryInterface.createTable("job_vacancy_panel_notices", {
      id,
      company_id: company,
      job_vacancy_id: ref("job_vacancies"),
      session_date: { type: Sequelize.DATEONLY, allowNull: false },
      // "HH:MM", in the company's time zone
      start_time: { type: Sequelize.STRING(5), allowNull: false },
      end_time: { type: Sequelize.STRING(5), allowNull: false },
      location: { type: Sequelize.STRING(255) },
      note: text,
      channels: { type: Sequelize.ARRAY(Sequelize.STRING(16)), allowNull: false },
      recipient_ids: ids,
      job_application_ids: ids,
      sent_by: user(),
      ...stamps,
    });

    await queryInterface.createTable("job_applications", {
      id,
      company_id: company,
      job_vacancy_id: ref("job_vacancies", "RESTRICT"),
      first_name: { type: Sequelize.STRING(100), allowNull: false },
      last_name: { type: Sequelize.STRING(100), allowNull: false },
      email: { type: Sequelize.STRING(254), allowNull: false },
      phone: { type: Sequelize.STRING(32), allowNull: false },
      linkedin_url: { type: Sequelize.STRING(500) },
      portfolio_url: { type: Sequelize.STRING(500) },
      cv_file_id: ref("files", "RESTRICT"),
      cover_letter_file_id: ref("files", "SET NULL", true),
      // careers_form | referral | email | job_board | agency | walk_in | other | other_job
      source: { type: Sequelize.STRING(32), allowNull: false, defaultValue: "careers_form" },
      stage: {
        type: Sequelize.ENUM("submitted", "screening", "shortlisted", "interviewing", "offered", "hired", "on_hold", "rejected", "withdrawn"),
        allowNull: false,
        defaultValue: "submitted",
      },
      stage_changed_by: user(),
      stage_changed_at: { type: Sequelize.DATE },
      open_to_other_roles: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      source_application_id: ref("job_applications", "SET NULL", true),
      ...stamps,
    });
    await queryInterface.createTable("job_application_answers", {
      id,
      company_id: company,
      job_application_id: ref("job_applications"),
      job_vacancy_question_id: ref("job_vacancy_questions", "SET NULL", true),
      label: { type: Sequelize.STRING(500), allowNull: false },
      type: { type: Sequelize.STRING(20), allowNull: false },
      position: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      value: { type: Sequelize.JSONB },
      ...stamps,
    });
    await queryInterface.createTable("job_application_notes", {
      id,
      company_id: company,
      job_application_id: ref("job_applications"),
      author_id: user(),
      body: { type: Sequelize.TEXT, allowNull: false },
      ...stamps,
    });
    await queryInterface.createTable("job_application_stage_history", {
      id,
      company_id: company,
      job_application_id: ref("job_applications"),
      from_stage: { type: Sequelize.STRING(32) },
      to_stage: { type: Sequelize.STRING(32), allowNull: false },
      changed_by: user(),
      ...stamps,
    });
    await queryInterface.createTable("job_application_interviews", {
      id,
      company_id: company,
      job_application_id: ref("job_applications"),
      scheduled_at: { type: Sequelize.DATE, allowNull: false },
      duration_minutes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 60 },
      // in_person | phone | video
      mode: { type: Sequelize.STRING(16), allowNull: false },
      location: { type: Sequelize.STRING(255) },
      instructions: text,
      interviewer_ids: ids,
      // scheduled | completed | cancelled
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: "scheduled" },
      feedback: text,
      // passed | failed | undecided
      outcome: { type: Sequelize.STRING(16) },
      scheduled_by: user(),
      completed_by: user(),
      completed_at: { type: Sequelize.DATE },
      ...stamps,
    });
    await queryInterface.createTable("job_application_evaluations", {
      id,
      company_id: company,
      job_application_id: ref("job_applications"),
      job_application_interview_id: ref("job_application_interviews"),
      evaluator_id: ref("users"),
      evaluation_form_id: ref("evaluation_forms", "SET NULL", true),
      form_name: { type: Sequelize.STRING(120), allowNull: false },
      // [{ criterion_id, title, guidance, weight, score }]
      criteria: { type: Sequelize.JSONB, allowNull: false },
      comments: text,
      recommendation: text,
      // draft | submitted
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: "draft" },
      // Weighted score in percent, when submitted
      score: { type: Sequelize.DECIMAL(5, 2) },
      submitted_at: { type: Sequelize.DATE },
      ...stamps,
    });
    await queryInterface.createTable("job_application_offers", {
      id,
      company_id: company,
      job_application_id: ref("job_applications"),
      salary_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      salary_currency: { type: Sequelize.STRING(3), allowNull: false, defaultValue: "GHS" },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      message: text,
      letter_file_id: ref("files", "SET NULL", true),
      // draft | sent | accepted | declined | withdrawn
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: "draft" },
      sent_at: { type: Sequelize.DATE },
      responded_at: { type: Sequelize.DATE },
      created_by: user(),
      ...stamps,
    });
    await queryInterface.addColumn("onboardings", "job_application_id", ref("job_applications", "SET NULL", true));

    await sequelize.query(`
      CREATE UNIQUE INDEX evaluation_forms_one_default ON evaluation_forms (company_id) WHERE is_default;
      CREATE INDEX evaluation_form_criteria_form ON evaluation_form_criteria (evaluation_form_id, position);
      CREATE UNIQUE INDEX job_vacancies_slug ON job_vacancies (slug);
      CREATE INDEX job_vacancies_status ON job_vacancies (company_id, status);
      CREATE INDEX job_vacancies_panel ON job_vacancies USING GIN (panel_member_ids);
      CREATE INDEX job_vacancy_questions_vacancy ON job_vacancy_questions (job_vacancy_id, position);
      CREATE INDEX job_vacancy_panel_notices_vacancy ON job_vacancy_panel_notices (job_vacancy_id);
      CREATE UNIQUE INDEX job_applications_vacancy_email ON job_applications (job_vacancy_id, email);
      CREATE INDEX job_applications_stage ON job_applications (job_vacancy_id, stage);
      CREATE INDEX job_applications_email ON job_applications (company_id, email);
      CREATE INDEX job_application_answers_application ON job_application_answers (job_application_id);
      CREATE INDEX job_application_notes_application ON job_application_notes (job_application_id);
      CREATE INDEX job_application_stage_history_application ON job_application_stage_history (job_application_id, "createdAt");
      CREATE INDEX job_application_interviews_application ON job_application_interviews (job_application_id, scheduled_at);
      CREATE UNIQUE INDEX job_application_evaluations_one ON job_application_evaluations (job_application_interview_id, evaluator_id);
      CREATE INDEX job_application_evaluations_application ON job_application_evaluations (job_application_id);
      CREATE INDEX job_application_offers_application ON job_application_offers (job_application_id);
      CREATE UNIQUE INDEX onboardings_job_application ON onboardings (job_application_id) WHERE job_application_id IS NOT NULL;
      ${TABLES.map(isolate).join("\n")}
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};

      -- The careers page, before anyone is signed in: whose an opening is
      CREATE FUNCTION staflow_vacancy_company(vacancy_slug text)
        RETURNS integer
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT company_id FROM job_vacancies WHERE slug = vacancy_slug AND status <> 'draft' $$;
      REVOKE ALL ON FUNCTION staflow_vacancy_company(text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_vacancy_company(text) TO ${APP_ROLE};
    `);

    // Every company starts with the default evaluation form
    const [companies] = await sequelize.query("SELECT id FROM companies");
    for (const c of companies) {
      const [[form]] = await sequelize.query(
        `INSERT INTO evaluation_forms (company_id, name, description, is_default) VALUES (:c, :name, :description, true) RETURNING id`,
        { replacements: { c: c.id, name: DEFAULT_FORM.name, description: DEFAULT_FORM.description } },
      );
      await queryInterface.bulkInsert(
        "evaluation_form_criteria",
        DEFAULT_FORM.criteria.map((k, position) => ({ ...k, company_id: c.id, evaluation_form_id: form.id, position })),
      );
    }
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query("DROP FUNCTION IF EXISTS staflow_vacancy_company(text)");
    await queryInterface.removeColumn("onboardings", "job_application_id");
    for (const t of [...TABLES].reverse()) await queryInterface.dropTable(t);
    await sequelize.query(`
      DROP TYPE IF EXISTS "enum_job_vacancies_employment_type";
      DROP TYPE IF EXISTS "enum_job_vacancies_workplace_type";
      DROP TYPE IF EXISTS "enum_job_vacancies_status";
      DROP TYPE IF EXISTS "enum_job_applications_stage";
    `);
  },
};

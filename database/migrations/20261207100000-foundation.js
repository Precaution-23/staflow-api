"use strict";

// Companies, their users and their files, plus what keeps companies apart:
// - app_company_id(): the company the connection is working for
//   (src/utils/tenancy.js sets it)
// - a row-level security policy on every table with a company_id
// - grants for the app's role, which those policies apply to (the owner,
//   who runs migrations, isn't held by them)
// - a few SECURITY DEFINER lookups for the moments before anyone is signed
//   in to a company (sign-in by email, a company's page by its slug)

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE, isolate } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    const { sequelize } = queryInterface;
    const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") };

    await sequelize.query(`
      CREATE OR REPLACE FUNCTION app_company_id() RETURNS integer
        LANGUAGE sql STABLE
        AS $$ SELECT nullif(current_setting('app.company_id', true), '')::integer $$;
    `);

    await queryInterface.createTable("companies", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      // The short name people see; legal_name goes on letters and documents
      name: { type: Sequelize.STRING(120), allowNull: false },
      legal_name: { type: Sequelize.STRING(200) },
      // In URLs: staflow.app/<slug>/login
      slug: { type: Sequelize.STRING(60), allowNull: false, unique: true },
      status: {
        type: Sequelize.ENUM("trial", "active", "suspended"),
        allowNull: false,
        defaultValue: "trial",
      },
      trial_ends_at: { type: Sequelize.DATE },
      setup_completed_at: { type: Sequelize.DATE },

      // Regional settings
      country: { type: Sequelize.STRING(2), allowNull: false, defaultValue: "GH" },
      timezone: { type: Sequelize.STRING(60), allowNull: false, defaultValue: "Africa/Accra" },
      currency: { type: Sequelize.STRING(3), allowNull: false, defaultValue: "GHS" },
      date_format: { type: Sequelize.STRING(12), allowNull: false, defaultValue: "DD/MM/YYYY" },
      // 0 = Sunday, 1 = Monday
      week_start: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 1 },

      // Branding
      brand_color: { type: Sequelize.STRING(7), allowNull: false, defaultValue: "#5B4BD6" },
      brand_color_dark: { type: Sequelize.STRING(7), allowNull: false, defaultValue: "#8F84E8" },
      logo_file_id: { type: Sequelize.INTEGER },
      icon_file_id: { type: Sequelize.INTEGER },
      favicon_file_id: { type: Sequelize.INTEGER },
      // A pattern name ("waves", "dots", …) or "photo" with login_photo_file_id
      login_background: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "waves" },
      login_photo_file_id: { type: Sequelize.INTEGER },
      welcome_message: { type: Sequelize.STRING(500) },
      default_theme: {
        type: Sequelize.ENUM("light", "dark", "system"),
        allowNull: false,
        defaultValue: "light",
      },

      // People
      employee_number_prefix: { type: Sequelize.STRING(10), allowNull: false, defaultValue: "" },
      employee_number_padding: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 4 },
      employee_number_next: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      show_birthdays: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      show_anniversaries: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },

      // Email
      email_footer: { type: Sequelize.STRING(1000) },
      reply_to_email: { type: Sequelize.STRING(254) },

      createdAt: now,
      updatedAt: now,
    });

    await queryInterface.createTable("users", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "companies", key: "id" },
        onDelete: "CASCADE",
      },
      // Stored lower-case; one StaFlow account per email for now
      email: { type: Sequelize.STRING(254), allowNull: false, unique: true },
      password_hash: { type: Sequelize.STRING(100) },
      first_name: { type: Sequelize.STRING(80), allowNull: false },
      last_name: { type: Sequelize.STRING(80), allowNull: false },
      avatar_file_id: { type: Sequelize.INTEGER },
      status: {
        type: Sequelize.ENUM("invited", "active", "disabled"),
        allowNull: false,
        defaultValue: "invited",
      },
      // Manager isn't a role: leading a department makes you one
      role: {
        type: Sequelize.ENUM("owner", "hr_admin", "employee"),
        allowNull: false,
        defaultValue: "employee",
      },
      employee_number: { type: Sequelize.STRING(30) },
      email_verified_at: { type: Sequelize.DATE },
      last_login_at: { type: Sequelize.DATE },
      // Light, dark or system: their own choice over the company's default
      theme: { type: Sequelize.ENUM("light", "dark", "system") },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addIndex("users", ["company_id", "status"]);
    await queryInterface.addIndex("users", ["company_id", "employee_number"], {
      unique: true,
      where: { employee_number: { [Sequelize.Op.ne]: null } },
    });

    await queryInterface.createTable("files", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      company_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "companies", key: "id" },
        onDelete: "CASCADE",
      },
      // public: logos and other branding; private: everything else
      bucket: { type: Sequelize.ENUM("public", "private"), allowNull: false },
      path: { type: Sequelize.STRING(500), allowNull: false, unique: true },
      // What it's for (logo, avatar, document, …): see UPLOAD_RULES
      area: { type: Sequelize.STRING(30), allowNull: false },
      // What it belongs to, e.g. ("user", 12)
      owner_type: { type: Sequelize.STRING(30) },
      owner_id: { type: Sequelize.INTEGER },
      original_name: { type: Sequelize.STRING(255), allowNull: false },
      content_type: { type: Sequelize.STRING(120), allowNull: false },
      size: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      // pending until a direct upload is checked
      status: {
        type: Sequelize.ENUM("pending", "ready"),
        allowNull: false,
        defaultValue: "pending",
      },
      uploaded_by: { type: Sequelize.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" },
      createdAt: now,
      updatedAt: now,
    });
    await queryInterface.addIndex("files", ["company_id", "owner_type", "owner_id"]);
    await queryInterface.addIndex("files", ["status", "createdAt"]);

    // Row-level security. companies is keyed on id rather than company_id.
    await sequelize.query(`
      ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
      CREATE POLICY companies_self ON companies
        USING (id = app_company_id())
        WITH CHECK (id = app_company_id());
      ${isolate("users")}
      ${isolate("files")}
    `);

    // The app's role: data only, and the sequences so sign-up can take a
    // company id before inserting it
    await sequelize.query(`
      GRANT USAGE ON SCHEMA public TO ${APP_ROLE};
      GRANT SELECT, INSERT, UPDATE, DELETE ON companies, users, files TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
      ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_ROLE};
      ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT USAGE, SELECT ON SEQUENCES TO ${APP_ROLE};
    `);

    // Lookups across companies, for before a company is known. Each returns
    // only what's needed to then work as that company.
    await sequelize.query(`
      CREATE FUNCTION staflow_user_by_email(p_email text)
        RETURNS TABLE (user_id integer, company_id integer)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT id, company_id FROM users WHERE email = lower(trim(p_email)) $$;

      CREATE FUNCTION staflow_company_by_slug(p_slug text)
        RETURNS integer
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT id FROM companies WHERE slug = lower(trim(p_slug)) AND status <> 'suspended' $$;

      CREATE FUNCTION staflow_slug_taken(p_slug text)
        RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT EXISTS (SELECT 1 FROM companies WHERE slug = lower(trim(p_slug))) $$;

      -- A file's company from its path (local private-file links)
      CREATE FUNCTION staflow_file_company(p_path text)
        RETURNS integer
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT company_id FROM files WHERE path = p_path $$;

      -- Direct uploads never completed (the nightly clean-up)
      CREATE FUNCTION staflow_stale_uploads(p_hours integer)
        RETURNS TABLE (id integer, company_id integer, bucket text, path text)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT id, company_id, bucket::text, path FROM files
              WHERE status = 'pending' AND "createdAt" < now() - make_interval(hours => p_hours) $$;

      REVOKE ALL ON FUNCTION staflow_user_by_email(text), staflow_company_by_slug(text),
        staflow_slug_taken(text), staflow_file_company(text), staflow_stale_uploads(integer) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_user_by_email(text), staflow_company_by_slug(text),
        staflow_slug_taken(text), staflow_file_company(text), staflow_stale_uploads(integer) TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query(`
      DROP FUNCTION IF EXISTS staflow_user_by_email(text);
      DROP FUNCTION IF EXISTS staflow_company_by_slug(text);
      DROP FUNCTION IF EXISTS staflow_slug_taken(text);
      DROP FUNCTION IF EXISTS staflow_file_company(text);
      DROP FUNCTION IF EXISTS staflow_stale_uploads(integer);
    `);
    await queryInterface.dropTable("files");
    await queryInterface.dropTable("users");
    await queryInterface.dropTable("companies");
    await sequelize.query(`
      DROP TYPE IF EXISTS enum_files_bucket, enum_files_status, enum_users_status, enum_users_role,
        enum_users_theme, enum_companies_status, enum_companies_default_theme;
      DROP FUNCTION IF EXISTS app_company_id();
    `);
  },
};

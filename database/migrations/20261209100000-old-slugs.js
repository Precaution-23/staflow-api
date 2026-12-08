"use strict";

// Old sign-in links keep working. When a company changes its slug, the old
// one is kept here (by a trigger, so nothing can forget to), its sign-in
// page still finds the company, and the web app moves people to the new
// link. An old slug stays the company's: no other company can take it.
// The app never reads this table directly, only through the functions.

require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const { APP_ROLE } = require("../rls");

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("company_old_slugs", {
      slug: { type: Sequelize.STRING(50), primaryKey: true },
      company_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "companies", key: "id" },
        onDelete: "CASCADE",
      },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn("now") },
    });
    await queryInterface.addIndex("company_old_slugs", ["company_id"]);
    await queryInterface.sequelize.query(`
      REVOKE ALL ON company_old_slugs FROM PUBLIC, ${APP_ROLE};

      CREATE FUNCTION staflow_keep_old_slug()
        RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
        AS $$
        BEGIN
          INSERT INTO company_old_slugs (slug, company_id) VALUES (OLD.slug, OLD.id)
            ON CONFLICT (slug) DO UPDATE SET company_id = EXCLUDED.company_id, "createdAt" = now();
          -- Going back to an old link makes it the current one again
          DELETE FROM company_old_slugs WHERE slug = NEW.slug;
          RETURN NEW;
        END $$;

      CREATE TRIGGER companies_keep_old_slug
        AFTER UPDATE OF slug ON companies
        FOR EACH ROW WHEN (OLD.slug IS DISTINCT FROM NEW.slug)
        EXECUTE FUNCTION staflow_keep_old_slug();

      -- The current slug first, then an old one
      CREATE OR REPLACE FUNCTION staflow_company_by_slug(p_slug text)
        RETURNS integer
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT c.id FROM companies c
            WHERE c.status <> 'suspended'
              AND (c.slug = lower(trim(p_slug))
                   OR c.id = (SELECT company_id FROM company_old_slugs WHERE slug = lower(trim(p_slug))))
            ORDER BY (c.slug = lower(trim(p_slug))) DESC
            LIMIT 1
        $$;

      -- Taken by another company, now or in the past. p_company may take
      -- its own old slugs back.
      DROP FUNCTION staflow_slug_taken(text);
      CREATE FUNCTION staflow_slug_taken(p_slug text, p_company integer DEFAULT NULL)
        RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$
          SELECT EXISTS (SELECT 1 FROM companies WHERE slug = lower(trim(p_slug))
                           AND id IS DISTINCT FROM p_company)
              OR EXISTS (SELECT 1 FROM company_old_slugs WHERE slug = lower(trim(p_slug))
                           AND company_id IS DISTINCT FROM p_company)
        $$;

      REVOKE ALL ON FUNCTION staflow_slug_taken(text, integer), staflow_keep_old_slug() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_slug_taken(text, integer) TO ${APP_ROLE};
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP TRIGGER IF EXISTS companies_keep_old_slug ON companies;
      DROP FUNCTION IF EXISTS staflow_keep_old_slug();
      CREATE OR REPLACE FUNCTION staflow_company_by_slug(p_slug text)
        RETURNS integer
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT id FROM companies WHERE slug = lower(trim(p_slug)) AND status <> 'suspended' $$;
      DROP FUNCTION IF EXISTS staflow_slug_taken(text, integer);
      CREATE FUNCTION staflow_slug_taken(p_slug text)
        RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
        AS $$ SELECT EXISTS (SELECT 1 FROM companies WHERE slug = lower(trim(p_slug))) $$;
      REVOKE ALL ON FUNCTION staflow_slug_taken(text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION staflow_slug_taken(text) TO ${APP_ROLE};
    `);
    await queryInterface.dropTable("company_old_slugs");
  },
};

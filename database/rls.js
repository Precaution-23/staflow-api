// Shared by migrations: row-level security for a table with a company_id,
// so the app's role only sees the current company's rows
// (src/utils/tenancy.js sets which company that is).
const APP_ROLE = process.env.APP_DB_ROLE || "staflow_app";

const isolate = (table) => `
  ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
  CREATE POLICY ${table}_company ON ${table}
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());
`;

module.exports = { APP_ROLE, isolate };

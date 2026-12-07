# staflow-api

The StaFlow API: HR for many companies, each kept apart from the others.
Node, Express, GraphQL (graphql-js), Sequelize and Postgres.

## Run it locally

```sh
cp .env.example .env      # then set JWT_SECRET and FILE_LINK_SECRET
yarn install
yarn db:setup             # creates the staflow_app role, staflow_dev and staflow_test
yarn migrate
NODE_ENV=test yarn migrate
yarn dev                  # http://localhost:3010/graphql (GraphiQL in development)
yarn test
```

Email in development goes to a local catcher on port 1025 (for example
Mailpit: `brew install mailpit && mailpit`).

## How companies are kept apart

Every table with a `company_id` has a Postgres row-level security policy, and
the app connects as `staflow_app`, a role those policies apply to.

- The server reads the access token and runs the rest of the request as its
  company (`src/utils/tenancy.js`, using `AsyncLocalStorage`).
- Each time Sequelize takes a connection from the pool, the company goes onto
  the connection (`app.company_id`). The policies only show and accept rows
  for that company, so a query without `where: { company_id }` still can't
  reach another company.
- Before anyone is signed in (sign-in by email, a company's page by its slug),
  a few `SECURITY DEFINER` functions return only the ids needed to carry on as
  that company.
- Migrations run as the database owner, which the policies don't hold.

New tenant tables: add `company_id`, then `isolate("<table>")` from
`database/rls.js` in the same migration. Add `stampCompany(Model)` to the
model so new rows take the current company.

## Files

Two buckets: **public** for branding (logo, icon, favicon, sign-in photo) and
**private** for everything else, read through 15-minute signed links.

- Images come through the API as base64 (`storeImage`). They're checked by
  their real bytes, SVGs are cleaned and drawn as PNG, and everything is
  resized.
- Documents go straight to storage: `requestUpload` returns a signed link, the
  browser PUTs the file, then `completeUpload` checks what arrived.
- The rules for each kind of upload are in `UPLOAD_RULES` in
  `src/helpers/files.js`.

`STORAGE_DRIVER=local` keeps files under `uploads/` and serves them from
`/files`. `STORAGE_DRIVER=gcs` uses `GCS_PUBLIC_BUCKET` and `GCS_PRIVATE_BUCKET`.
Both buckets need CORS allowing GET and PUT from the web app's origin.

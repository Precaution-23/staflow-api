const { AsyncLocalStorage } = require("async_hooks");

// Keeps each company's data apart.
//
// Every table with a company_id has a row-level security policy that only
// shows rows where company_id = app_company_id(), which reads the
// connection's "app.company_id" setting. The app connects as a role those
// policies apply to (APP_DB_ROLE), so a query that forgets
// `where: { company_id }` still can't see another company's rows.
//
// Which company a request is working for lives in AsyncLocalStorage, set
// once the request's token is checked (src/server.js). Each time Sequelize
// takes a connection from the pool, the hook below puts that company on the
// connection. Transactions take their connection the same way, so nested
// ones are covered too. With no company (public operations) the setting is
// empty and tenant tables show nothing.

const store = new AsyncLocalStorage();

// { companyId, userId } for the current request, or undefined
const current = () => store.getStore();

const companyId = () => current()?.companyId ?? null;

// Runs fn as the given company (and user); everything it awaits inherits it
const runAs = (ctx, fn) => store.run({ ...ctx }, fn);

// Runs fn with no company: tenant tables show nothing
const runPublic = (fn) => store.run({}, fn);

// For public operations that find out the company on the way (sign-in, a
// token link, a company's sign-in page): switches the rest of the request
// to it, so the fields GraphQL resolves afterwards (user, company, logo, …)
// see its rows too. Outside a request it works like runAs.
function switchTo(ctx, fn) {
  const s = store.getStore();
  if (!s) return runAs(ctx, fn);
  Object.assign(s, ctx);
  return fn();
}

function install(sequelize) {
  sequelize.addHook("afterPoolAcquire", async (connection) => {
    const id = `${companyId() ?? ""}`;
    // Skip the round trip when the connection already has it
    if (connection.__staflowCompany === id) return;
    await connection.query("select set_config('app.company_id', $1, false)", [id]);
    connection.__staflowCompany = id;
  });
}

// For a transaction that creates the company it then works in (sign-up):
// sets the company for the rest of that transaction only.
const setTransactionCompany = (sequelize, id, transaction) =>
  sequelize.query("select set_config('app.company_id', :id, true)", {
    replacements: { id: `${id}` },
    transaction,
  });

module.exports = { current, companyId, runAs, runPublic, switchTo, install, setTransactionCompany };

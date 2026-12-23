require("dotenv").config({ path: __dirname + "/../.env", quiet: true });

const express = require("express");
const { graphqlHTTP } = require("express-graphql");
const morgan = require("morgan");
const cors = require("cors");
const helmet = require("helmet");

const schema = require("./schema/internal");
const tenancy = require("./utils/tenancy");
const { verifyAccess, verifyAdmin } = require("./helpers/jwt");
const { signedIn } = require("./context");
const fileRoutes = require("./routes/files");
const appRoutes = require("./routes/app");

const app = express();

// Number of proxies in front of the app, so req.ip is the client's address
app.set("trust proxy", Number(process.env.TRUST_PROXY || 1));

const origins = `${process.env.CORS_ORIGINS || process.env.WEB_URL || ""}`
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

// Each company works at its own address in front of WEB_URL
// (kente.staflow.app), and the admin portal at admin.staflow.app
const site = (() => {
  try {
    return process.env.WEB_URL ? new URL(process.env.WEB_URL) : null;
  } catch {
    return null;
  }
})();
const onSite = (origin) => {
  if (!site) return false;
  try {
    const url = new URL(origin);
    const name = url.host.slice(0, -(site.host.length + 1));
    return (
      url.protocol === site.protocol &&
      url.host.endsWith(`.${site.host}`) &&
      /^[a-z0-9-]+$/.test(name)
    );
  } catch {
    return false;
  }
};
app.use(
  cors({
    origin: origins.length
      ? (origin, done) =>
          done(null, !origin || origins.includes(origin) || onSite(origin))
      : true,
  }),
);
// Images and files are loaded by the web app from another origin
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
if (process.env.NODE_ENV !== "test") app.use(morgan("dev"));

// Reads the access token and works as its company for the rest of the
// request: every query from here on only sees that company's rows.
app.use((req, _res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const auth = verifyAccess(token);
  if (auth)
    return tenancy.runAs(
      { companyId: auth.companyId, userId: auth.userId },
      next,
    );
  // The admin portal works with no company: tenant tables show nothing
  // unless an admin field switches to one (src/helpers/admin.js)
  const admin = verifyAdmin(token);
  tenancy.runAs(admin ? { adminId: admin.adminId } : {}, next);
});

app.use("/files", fileRoutes);
app.use("/app", appRoutes);

// express-graphql answers 500 when a top-level field fails, even for a
// form's field errors. GraphQL over HTTP says JSON answers use 200 and
// carry their errors in the body, which is also what Apollo expects to
// read them (field messages, "Please sign in").
const errorsAre200 = (_req, res, next) => {
  let status = 200;
  Object.defineProperty(res, "statusCode", {
    configurable: true,
    get: () => status,
    set: (value) => {
      status = value === 500 ? 200 : value;
    },
  });
  next();
};

app.use(
  "/graphql",
  express.json({ limit: "15mb" }),
  errorsAre200,
  graphqlHTTP((req, _res, params) => {
    // Only queries share one look-up of who's calling (src/context.js).
    // Anything that mentions a mutation doesn't.
    const request = { reads: !/\bmutation\b/.test(`${params?.query ?? ""}`) };
    return {
      schema,
      graphiql: process.env.NODE_ENV !== "production",
      // Lazy: only resolvers that need a signed-in user call context()
      context: Object.assign((options) => signedIn(options, request), {
        ip: req.ip,
        userAgent: `${req.get("user-agent") || ""}`.substring(0, 500),
      }),
      customFormatErrorFn: (error) => ({
        message: error.message,
        locations: error.locations,
        path: error.path,
        ...(error.originalError?.errors
          ? { extensions: { fields: error.originalError.errors } }
          : {}),
      }),
    };
  }),
);

app.get("/", (_req, res) => res.json({ ok: true, service: "staflow-api" }));

module.exports = app;

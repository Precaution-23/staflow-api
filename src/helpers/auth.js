const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const { signAccess, ACCESS_TTL } = require("./jwt");

const { AuthToken, User } = models;

// How long each kind of token works
const TTL = {
  invite: 7 * 24 * 3600e3,
  verify_email: 3 * 24 * 3600e3,
  reset_password: 3600e3,
  refresh: 30 * 24 * 3600e3,
};

const newToken = () => crypto.randomBytes(32).toString("base64url");
const hashToken = (token) => crypto.createHash("sha256").update(`${token ?? ""}`).digest("hex");

/**
 * Creates a token for a user and returns it (only its hash is stored).
 * Runs as the user's company.
 */
async function issueToken(user, kind, { createdBy, family, userAgent, transaction } = {}) {
  const token = newToken();
  await AuthToken.create(
    {
      company_id: user.company_id,
      user_id: user.id,
      kind,
      token_hash: hashToken(token),
      family: family ?? null,
      expires_at: new Date(Date.now() + TTL[kind]),
      created_by: createdBy ?? null,
      user_agent: userAgent ? `${userAgent}`.substring(0, 500) : null,
    },
    { transaction },
  );
  return token;
}

/**
 * Finds the company a token belongs to, switches the request to it and runs
 * fn(row). row is null when there's no such token of that kind.
 */
async function withToken(token, kind, fn) {
  const hash = hashToken(token);
  const [[found]] = await sequelize.query("SELECT staflow_token_company(:hash) AS company_id", {
    replacements: { hash },
  });
  if (!found?.company_id) return tenancy.runPublic(() => fn(null));
  return tenancy.switchTo({ companyId: found.company_id }, async () => {
    const row = await AuthToken.findOne({ where: { token_hash: hash, kind } });
    return fn(row);
  });
}

// Marks a person's live tokens of these kinds used, e.g. old reset links
const retireTokens = (userId, kinds, transaction) =>
  AuthToken.update(
    { used_at: new Date() },
    { where: { user_id: userId, kind: kinds, used_at: null }, transaction },
  );

// 👉 Passwords
const MIN_PASSWORD = 8;

function passwordErrors(password, { email, field = "password" } = {}) {
  const p = `${password ?? ""}`;
  if (p.length < MIN_PASSWORD) return [{ field, message: `Use at least ${MIN_PASSWORD} characters for your password` }];
  if (p.length > 200) return [{ field, message: "That password is too long" }];
  if (/^(.)\1+$/.test(p)) return [{ field, message: "Use more than one repeated character" }];
  if (email && p.toLowerCase() === `${email}`.toLowerCase()) {
    return [{ field, message: "Your password can't be your email" }];
  }
  return [];
}

const hashPassword = (password) => bcrypt.hash(`${password}`, 12);

// Compared against when there's no user, so a wrong email takes as long as
// a wrong password and doesn't reveal who has an account
const DUMMY_HASH = bcrypt.hashSync("staflow-no-such-user", 12);
const checkPassword = (password, hash) => bcrypt.compare(`${password ?? ""}`, hash || DUMMY_HASH);

// 👉 Too many tries. In memory, so per API process: enough for one server.
const attempts = new Map();
function limit(key, { max, minutes }) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + minutes * 60e3 });
    return;
  }
  entry.count += 1;
  if (entry.count > max) {
    const wait = Math.ceil((entry.resetAt - now) / 60e3);
    throw new Error(`Too many attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
  }
}
const clearLimit = (key) => attempts.delete(key);
const resetLimits = () => attempts.clear();

// 👉 Sessions: a short access token and a refresh token that changes each
// time it's used. Runs as the user's company.
async function startSession(user, { userAgent, family } = {}) {
  const refresh = await issueToken(user, "refresh", { family: family ?? crypto.randomUUID(), userAgent });
  return {
    access_token: signAccess(user),
    refresh_token: refresh,
    expires_in: parseInt(ACCESS_TTL, 10) * 3600,
    user,
  };
}

/**
 * Swaps a refresh token for a new session. A token that was already used
 * means someone else has a copy: every token from that sign-in is ended.
 */
async function refreshSession(token, { userAgent } = {}) {
  return withToken(token, "refresh", async (row) => {
    const signInAgain = new Error("Please sign in again");
    if (!row) throw signInAgain;
    if (row.used_at) {
      await AuthToken.update(
        { used_at: new Date() },
        { where: { family: row.family, kind: "refresh", used_at: null } },
      );
      throw signInAgain;
    }
    if (row.expires_at < new Date()) throw signInAgain;

    const user = await User.findByPk(row.user_id);
    if (!user || user.status !== "active") throw signInAgain;
    // Only one request can use it: the update only matches while unused
    const [claimed] = await AuthToken.update(
      { used_at: new Date() },
      { where: { id: row.id, used_at: null } },
    );
    if (!claimed) throw signInAgain;
    return startSession(user, { userAgent, family: row.family });
  });
}

// Ends the sign-in this refresh token belongs to
async function endSession(token) {
  return withToken(token, "refresh", async (row) => {
    if (!row) return true;
    await AuthToken.update(
      { used_at: new Date() },
      { where: { family: row.family, kind: "refresh", used_at: null } },
    );
    return true;
  });
}

// The user and company for an email, if there's an account
async function findAccount(email) {
  const [[row]] = await sequelize.query("SELECT * FROM staflow_user_by_email(:email)", {
    replacements: { email: `${email ?? ""}` },
  });
  return row ?? null;
}

const requireFields = (args, labels) => {
  const errors = Object.entries(labels)
    .filter(([field]) => !`${args[field] ?? ""}`.trim())
    .map(([field, label]) => ({ field, message: `${label} is required` }));
  if (errors.length) throw new RequestError(errors);
};

const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(`${v ?? ""}`.trim()) && `${v}`.length <= 254;

module.exports = {
  TTL,
  hashToken,
  issueToken,
  withToken,
  retireTokens,
  passwordErrors,
  hashPassword,
  checkPassword,
  limit,
  clearLimit,
  resetLimits,
  startSession,
  refreshSession,
  endSession,
  findAccount,
  requireFields,
  isEmail,
};

const crypto = require("crypto");
const { models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const { sendEmail, webUrl } = require("./email");
const { limit } = require("./auth");
const subscription = require("./subscription");

const { SigningSigner, SigningRequest, Company } = models;

// Signing for people outside the company, who have no StaFlow account.
//
// Each gets a private link: /sign/<company>-<signer>-<version>-<mac> (no
// dots, which web servers take for a file). The
// mac is an HMAC of the rest, so a made-up link is turned away before the
// database is touched, and the company in it says whose rows to read.
// Raising the signer's link_version (when the part goes to someone else)
// makes the old link stop working. Links work for 30 days after the last
// email about it, and for 30 days after completion to download the signed
// copy.
//
// Opening the document needs a 6-digit code emailed to the same address
// (10 minutes, 5 tries). A right code gives a session: a signed token good
// for 2 hours, which the page sends with each request.

const SECRET = () => process.env.SIGNING_LINK_SECRET || process.env.JWT_SECRET || "";
const LINK_DAYS = 30;
const CODE_MINUTES = 10;
const CODE_TRIES = 5;
const RESEND_SECONDS = 60;
const SESSION_HOURS = 2;
const DAY = 86400000;

const mac = (text) => crypto.createHmac("sha256", SECRET()).update(text).digest("base64url");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const fail = (field, message) => new RequestError([{ field, message }]);

// 👉 Links

const linkToken = (signer) => {
  const body = `${signer.company_id}-${signer.id}-${signer.link_version}`;
  return `${body}-${mac(`link:${body}`)}`;
};
const linkUrl = (signer) => webUrl(`/sign/${linkToken(signer)}`);

// { companyId, signerId, version } from a link, or null if it's been tampered with
function readLink(token) {
  const m = /^(\d{1,10})-(\d{1,10})-(\d{1,10})-([A-Za-z0-9_-]{43})$/.exec(`${token ?? ""}`);
  if (!m) return null;
  if (!same(m[4], mac(`link:${m[1]}-${m[2]}-${m[3]}`))) return null;
  return { companyId: Number(m[1]), signerId: Number(m[2]), version: Number(m[3]) };
}

// Keeps a link working for another 30 days from now (or from `from`)
const linkUntil = (from = new Date()) => new Date(from.getTime() + LINK_DAYS * DAY);

const BROKEN = "This link isn't valid. Ask whoever sent it to send it again.";
const ENDED = "This link can't be used right now. Ask whoever sent it about it.";

/**
 * Finds what a link is for and switches the request to its company. Returns
 * { signer, request, company }. Throws a readable reason when the link is
 * wrong, for someone else now, or expired.
 */
async function fromLink(token) {
  const link = readLink(token);
  if (!link) throw new Error(BROKEN);
  return tenancy.switchTo({ companyId: link.companyId }, async () => {
    const signer = await SigningSigner.findByPk(link.signerId);
    if (!signer || !signer.outside || signer.link_version !== link.version) throw new Error(BROKEN);
    const [request, company] = await Promise.all([SigningRequest.findByPk(signer.request_id), Company.findByPk(link.companyId)]);
    if (!request || !company || company.status === "suspended") throw new Error(BROKEN);
    if (!(await subscription.forCompany(company)).active) throw new Error(ENDED);
    return { signer, request, company, expired: !signer.link_expires_at || signer.link_expires_at < new Date() };
  });
}

// 👉 Codes

const codeHash = (signer, code) => mac(`code:${signer.id}:${signer.link_version}:${code}`);

/**
 * Emails a new 6-digit code. Once a minute at most, and 10 an hour.
 */
async function sendCode(token) {
  const { signer, request, company, expired } = await fromLink(token);
  if (expired) throw new Error("This link has expired. Ask whoever sent it to send it again.");
  if (signer.code_sent_at && Date.now() - signer.code_sent_at.getTime() < RESEND_SECONDS * 1000) {
    throw new Error("We've just sent a code. Wait a minute before asking for another.");
  }
  limit(`signing-code:${signer.id}`, { max: 10, minutes: 60 });
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  await signer.update({
    code_hash: codeHash(signer, code),
    code_sent_at: new Date(),
    code_expires_at: new Date(Date.now() + CODE_MINUTES * 60000),
    code_attempts: 0,
  });
  await sendEmail(company, signer.email, "signingCode", { first_name: `${signer.name}`.split(" ")[0], title: request.title, code });
  return true;
}

// 👉 Sessions, once the code is right

const sessionFor = (signer) => {
  const body = Buffer.from(
    JSON.stringify({ c: signer.company_id, s: signer.id, v: signer.link_version, exp: Date.now() + SESSION_HOURS * 3600000 }),
  ).toString("base64url");
  return `${body}.${mac(`session:${body}`)}`;
};

function readSession(session, signer) {
  const [body, sig] = `${session ?? ""}`.split(".");
  if (!body || !sig || !same(sig, mac(`session:${body}`))) return false;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() && p.s === signer.id && p.c === signer.company_id && p.v === signer.link_version;
  } catch {
    return false;
  }
}

/**
 * Checks a code. Returns a session token for this link.
 */
async function verifyCode(token, code) {
  const { signer, expired } = await fromLink(token);
  if (expired) throw new Error("This link has expired. Ask whoever sent it to send it again.");
  limit(`signing-verify:${signer.id}`, { max: 20, minutes: 60 });
  const given = `${code ?? ""}`.replace(/\s/g, "");
  if (!signer.code_hash || !signer.code_expires_at || signer.code_expires_at < new Date()) {
    throw fail("code", "That code has expired. Ask for a new one.");
  }
  if (signer.code_attempts >= CODE_TRIES) throw fail("code", "Too many wrong codes. Ask for a new one.");
  if (!/^\d{6}$/.test(given) || !same(codeHash(signer, given), signer.code_hash)) {
    await signer.increment("code_attempts");
    throw fail("code", "That code isn't right. Check the email and try again.");
  }
  await signer.update({ code_hash: null, code_expires_at: null, code_attempts: 0, verified_at: signer.verified_at || new Date() });
  return sessionFor(signer);
}

/**
 * For every step after the code: the link and session must match. Returns
 * { signer, request, company }.
 */
async function openWithSession(token, session) {
  const found = await fromLink(token);
  if (found.expired) throw new Error("This link has expired. Ask whoever sent it to send it again.");
  if (!readSession(session, found.signer)) throw new Error("Please confirm the code we email you to open this document.");
  return found;
}

// 👉 What the public page shows

// "k***@example.com"
const emailHint = (email) => {
  const [user, domain] = `${email}`.split("@");
  return `${user.slice(0, 1)}${"*".repeat(Math.max(2, Math.min(user.length - 1, 6)))}@${domain}`;
};

function stateOf(found) {
  const { signer, request, expired } = found;
  if (request.status === "cancelled") return "cancelled";
  if (request.status === "declined" || signer.status === "declined") return "declined";
  if (expired) return "expired";
  if (request.status === "completed") return "completed";
  if (signer.status === "completed") return "done";
  if (signer.status === "waiting") return "waiting";
  return "open";
}

/**
 * What a link is for, before the code: for the page's first screen.
 */
async function summary(token) {
  const found = await fromLink(token);
  return {
    company: found.company,
    title: found.request.title,
    name: found.signer.name,
    email_hint: emailHint(found.signer.email),
    state: stateOf(found),
  };
}

// Opening needs it to be their turn (or after); the signed copy needs it completed
function checkCanOpen(found) {
  const state = stateOf(found);
  const reasons = {
    cancelled: "This document was cancelled, so there's nothing more to do with it.",
    declined: "This document was declined, so it has stopped.",
    waiting: "It isn't your turn yet. We'll email you when it is.",
  };
  if (reasons[state]) throw new Error(reasons[state]);
}

async function documentFor(found) {
  const { fileUrl } = require("./files");
  const { request, signer } = found;
  const [file, completed, fields] = await Promise.all([
    models.File.findByPk(request.file_id),
    request.completed_file_id ? models.File.findByPk(request.completed_file_id) : null,
    models.SigningField.findAll({ where: { request_id: request.id }, order: [["position", "ASC"], ["id", "ASC"]] }),
  ]);
  return {
    title: request.title,
    message: request.message,
    status: request.status,
    due_date: request.due_date,
    allow_decline: request.allow_decline,
    pages: request.pages,
    roles: request.roles,
    my_role_key: signer.role_key,
    my_status: signer.status,
    name: signer.name,
    fields,
    file_name: file?.original_name ?? "",
    file_url: file ? await fileUrl(file) : null,
    completed_url: completed ? await fileUrl(completed) : null,
    completed_sha256: request.completed_sha256,
  };
}

/**
 * The document, once the code is confirmed. Notes when they first open it.
 */
async function openDocument(token, session, meta) {
  const signing = require("./signing");
  const found = await openWithSession(token, session);
  checkCanOpen(found);
  if (found.request.status === "sent") await signing.markViewed(found.signer, meta);
  return documentFor(found);
}

async function submit(token, session, values, meta) {
  const signing = require("./signing");
  const found = await openWithSession(token, session);
  checkCanOpen(found);
  await signing.submitValues({ company: found.company }, found.request, found.signer, values, meta);
  return documentFor({ ...found, request: await found.request.reload(), signer: await found.signer.reload() });
}

async function decline(token, session, reason, meta) {
  const signing = require("./signing");
  const found = await openWithSession(token, session);
  checkCanOpen(found);
  await signing.declineRequest({ company: found.company }, found.request, found.signer, reason, meta);
  return documentFor({ ...found, request: await found.request.reload(), signer: await found.signer.reload() });
}

module.exports = {
  summary,
  openDocument,
  submit,
  decline,
  LINK_DAYS, linkToken, linkUrl, linkUntil, readLink, fromLink, sendCode, verifyCode, openWithSession, sessionFor };

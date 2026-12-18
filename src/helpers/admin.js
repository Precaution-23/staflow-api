// 👉 The StaFlow team's admin portal: companies, their plans and their
// requests to change plan.
//
// Admins belong to no company. Lists across companies come from SECURITY
// DEFINER functions that only read (staflow_plan_companies,
// staflow_plan_requests); every change runs as the company it changes,
// so row-level security still applies to it.
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const auth = require("./auth");
const { signAdmin } = require("./jwt");
const { PLAN_KEYS, planOf, currentPlan, inTrial, monthlyCost } = require("./plans");
const { sendQuietly, webUrl, escapeHtml } = require("./email");
const subscription = require("./subscription");

const { PlatformAdmin, PlanRequest, Company } = models;

const SIGN_IN_AGAIN = "Please sign in to the admin portal";
const fail = (field, message) => new RequestError([{ field, message }]);
const today = () => new Date().toISOString().slice(0, 10);
// A DATE column as YYYY-MM-DD (pg may give a Date or a string)
const ymd = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));

// The signed-in admin, or "Please sign in…"
async function signedInAdmin() {
  const adminId = tenancy.current()?.adminId;
  if (!adminId) throw new Error(SIGN_IN_AGAIN);
  const admin = await PlatformAdmin.findByPk(adminId);
  if (!admin || admin.disabled_at) throw new Error(SIGN_IN_AGAIN);
  return admin;
}

async function signIn(email, password, { ip } = {}) {
  auth.limit(`admin-signin:${ip}`, { max: 10, minutes: 15 });
  const admin = await PlatformAdmin.findOne({ where: { email: `${email ?? ""}`.trim().toLowerCase() } });
  // Same answer and timing whether or not the email has an account
  const ok = await auth.checkPassword(password, admin?.password_hash);
  if (!admin || !ok || admin.disabled_at) throw new Error("That email and password don't match an admin account");
  await admin.update({ last_signed_in_at: new Date() });
  return { token: signAdmin(admin), admin };
}

// Runs fn as the company (and still as the admin)
const asCompany = (companyId, fn) => tenancy.runAs({ ...tenancy.current(), companyId: Number(companyId) }, fn);

// 👉 Companies, with what each pays

function withBilling(row, now = new Date(), invoices = []) {
  const people = Number(row.active_people);
  const plan = planOf(row.plan);
  const cost = monthlyCost(plan, people);
  const trial = inTrial(row, now);
  const freeUntil = ymd(row.free_until);
  const free = !!freeUntil && freeUntil >= today();
  return {
    ...row,
    free_until: freeUntil,
    active_people: people,
    in_trial: trial,
    current_plan: currentPlan(row, now).key,
    billed_people: cost.billed_people,
    monthly_amount: cost.amount,
    // Owed this month: nothing in a trial, free months or suspended
    due_amount: trial || free || row.status === "suspended" ? 0 : cost.amount,
    ...access(row, invoices),
  };
}

// Whether it can use StaFlow today, from its invoices
function access(row, invoices) {
  const s = subscription.standing(row, invoices.filter((i) => Number(i.company_id) === Number(row.id)));
  return { subscription_active: s.active, access_until: s.ends_on, access_ending: s.ending, access_ended_on: s.ended_on };
}

async function companies() {
  const [rows, invoices] = await Promise.all([
    sequelize.query("SELECT * FROM staflow_plan_companies()", { type: sequelize.QueryTypes.SELECT }),
    sequelize.query("SELECT * FROM staflow_invoices(NULL, NULL)", { type: sequelize.QueryTypes.SELECT }),
  ]);
  return rows.map((r) => withBilling(r, new Date(), invoices));
}

async function company(id) {
  return (await companies()).find((c) => Number(c.id) === Number(id)) ?? null;
}

const requests = ({ pendingOnly = false, companyId = null } = {}) =>
  sequelize.query("SELECT * FROM staflow_plan_requests(:pending, :company)", {
    replacements: { pending: !!pendingOnly, company: companyId ? Number(companyId) : null },
    type: sequelize.QueryTypes.SELECT,
  });

// 👉 Changing a company's plan

function checkPlan(plan, freeUntil) {
  if (!PLAN_KEYS.includes(plan)) throw fail("plan", "Choose a plan");
  if (freeUntil && !/^\d{4}-\d{2}-\d{2}$/.test(freeUntil)) throw fail("free_until", "Use a date like 2027-03-31");
}

// Tells whoever asked what the StaFlow team decided
function tellRequester(companyRow, request, approved) {
  if (!request.requester_email) return;
  sendQuietly(companyRow, request.requester_email, "planDecision", {
    from_name: "StaFlow",
    reply_to: process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app",
    first_name: `${request.requester_name ?? ""}`.split(" ")[0] || "there",
    plan_name: planOf(request.to_plan).name,
    approved_html: approved ? "<p>It's done: the new plan is on now.</p>" : "",
    declined_html: approved ? "" : "<p>We haven't made this change. We'll be in touch to talk it through.</p>",
    note_html: request.note ? `<p><em>${escapeHtml(request.note)}</em></p>` : "",
    button: { label: "See your plan", url: webUrl("/settings/plan") },
  });
}

/**
 * Moves a company to a plan, now. Any pending request is settled: approved
 * if it asked for this plan, otherwise declined. The change goes in the
 * company's history.
 */
async function setPlan(admin, companyId, { plan, free_until: freeUntil, note }) {
  checkPlan(plan, freeUntil);
  return asCompany(companyId, () =>
    sequelize.transaction(async (transaction) => {
      const c = await Company.findByPk(companyId, { transaction });
      if (!c) throw new Error("Company not found");
      const from = c.plan;
      await c.update(
        {
          plan,
          // A plan the team sets ends any trial
          status: c.status === "suspended" ? "suspended" : "active",
          requested_plan: null,
          plan_requested_at: null,
          ...(freeUntil !== undefined ? { free_until: freeUntil || null } : {}),
        },
        { transaction },
      );
      const decided = { admin_id: admin.id, admin_name: admin.name, decided_at: new Date() };
      const pending = await PlanRequest.findAll({ where: { status: "pending" }, transaction });
      for (const r of pending) {
        const approved = r.to_plan === plan;
        await r.update({ ...decided, status: approved ? "approved" : "declined", note: approved ? note || null : `Moved to ${planOf(plan).name} instead` }, { transaction });
        transaction.afterCommit(() => tellRequester(c, r, approved));
      }
      await PlanRequest.create(
        { kind: "change", from_plan: from, to_plan: plan, status: "approved", free_until: freeUntil || null, note: note || null, ...decided },
        { transaction },
      );
      return c;
    }),
  ).then(() => company(companyId));
}

async function declineRequest(admin, companyId, requestId, note) {
  return asCompany(companyId, () =>
    sequelize.transaction(async (transaction) => {
      const r = await PlanRequest.findOne({ where: { id: requestId, status: "pending" }, transaction });
      if (!r) throw new Error("That request was already decided");
      const c = await Company.findByPk(companyId, { transaction });
      await r.update({ status: "declined", note: note || null, admin_id: admin.id, admin_name: admin.name, decided_at: new Date() }, { transaction });
      await c.update({ requested_plan: null, plan_requested_at: null }, { transaction });
      transaction.afterCommit(() => tellRequester(c, r, false));
    }),
  ).then(() => company(companyId));
}

// Approving a request is moving the company to the plan it asked for
async function approveRequest(admin, companyId, requestId, { free_until: freeUntil, note } = {}) {
  const r = await asCompany(companyId, () => PlanRequest.findOne({ where: { id: requestId, status: "pending" } }));
  if (!r) throw new Error("That request was already decided");
  return setPlan(admin, companyId, { plan: r.to_plan, free_until: freeUntil, note });
}

// A trial of every module (Complete) for this many days from today
async function giveTrial(admin, companyId, days) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw fail("days", "Give a number of days from 1 to 365");
  return asCompany(companyId, async () => {
    const c = await Company.findByPk(companyId);
    if (!c) throw new Error("Company not found");
    const ends = new Date(Date.now() + n * 86400000);
    await c.update({ status: "trial", trial_ends_at: ends });
    await PlanRequest.create({
      kind: "change",
      from_plan: c.plan,
      to_plan: c.plan,
      status: "approved",
      note: `Free trial of everything until ${ends.toISOString().slice(0, 10)}`,
      admin_id: admin.id,
      admin_name: admin.name,
      decided_at: new Date(),
    });
  }).then(() => company(companyId));
}

module.exports = { signedInAdmin, signIn, companies, company, requests, setPlan, approveRequest, declineRequest, giveTrial, withBilling };

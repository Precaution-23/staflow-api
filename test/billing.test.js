const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail, unique } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");
const tenancy = require("../src/utils/tenancy");
const billing = require("../src/helpers/billing");

let api;
let acme;
let adminToken;
const extra = [];

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const asAdmin = (query, vars) => api.gql(query, vars, adminToken);
const asAcme = (fn) => tenancy.runAs({ companyId: acme.company.id }, fn);
const day = (d) => asAcme(() => billing.runDaily(d));
const standing = () => asAcme(() => billing.standing("2027-01-02"));
// Adds active people straight to the database (quicker than inviting them)
const hire = (n) =>
  asAcme(async () => {
    for (let i = 0; i < n; i++)
      extra.push(await models.User.create({ company_id: acme.company.id, email: `p${unique()}@example.com`, first_name: "Esi", last_name: "Ofori", status: "active" }));
  });
const leave = (n) => asAcme(() => Promise.all(extra.splice(0, n).map((u) => u.update({ status: "disabled" }))));
const checks = () => asAcme(() => models.BillingCheck.findAll({ order: [["check_on", "ASC"]] }));
const ownerEmail = () => acme.owner.user.email;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
  ok(await asAdmin(`mutation ($c: ID!) { adminSetPlan(company_id: $c, plan: "complete", free_until: "") { id } }`, { c: acme.company.id }));
});

after(async () => {
  await api.close();
});

test("a change counts at 5 people, or 10% from 50 people up, either way", () => {
  assert.equal(billing.counts(20, 22), false, "small teams wait for 5 people");
  assert.equal(billing.counts(20, 24), false);
  assert.equal(billing.counts(20, 25), true);
  assert.equal(billing.counts(30, 25), true, "5 fewer");
  assert.equal(billing.counts(49, 54), true, "under 50: 5 people");
  assert.equal(billing.counts(60, 65), false, "from 50: 10% (6 of 60)");
  assert.equal(billing.counts(60, 66), true);
  assert.equal(billing.counts(200, 219), false);
  assert.equal(billing.counts(200, 180), true, "20 fewer is 10%");
  assert.deepEqual(billing.checkDates({ period_start: "2027-01-01", period_end: "2027-12-31" }), ["2027-04-01", "2027-07-01", "2027-10-01"]);
});

test("a year with a growing, then shrinking, team: warned, topped up, credited", async () => {
  // 2 people: billed for 20 on the year's invoice
  ok(await asAdmin(`mutation ($c: ID!) { adminCreateInvoice(company_id: $c, period_start: "2027-01-01", free_months: 0) { id amount } }`, { c: acme.company.id }));
  assert.equal((await standing()).covered_people, 20);

  // 5 people: still under 20, nothing to say
  await hire(3);
  await day("2027-03-18");
  assert.equal((await checks()).length, 0);

  // 25 people: 5 more than paid for. Warned 14 days ahead of 1 April
  await hire(20);
  let s = await standing();
  assert.deepEqual([s.projected, s.projected_people, s.projected_months, s.projected_amount], ["grew", 5, 9, 5 * 45 * 9]);
  await day("2027-03-18");
  const notice = await waitForEmail(ownerEmail(), "billingNotice");
  assert.match(notice.vars.change_html, /top-up invoice for 5 people/);
  assert.match(notice.vars.change_html, /1 April 2027/);
  s = await standing();
  assert.equal(s.warned, true);
  assert.equal(s.acts_on, "2027-04-01");

  // Not before the date; on it, the top-up invoice goes out
  await day("2027-03-25");
  assert.equal((await checks())[0].status, "warned");
  await day("2027-04-01");
  const [grew] = await checks();
  assert.equal(grew.status, "topup");
  const topup = await asAcme(() => models.Invoice.findByPk(grew.topup_invoice_id));
  assert.deepEqual([topup.kind, topup.billed_people, topup.months, topup.amount, topup.period_start], ["topup", 5, 9, 2025, "2027-04-01"]);
  const mail = await waitForEmail(ownerEmail(), "invoice");
  assert.equal(mail.vars.number, topup.number);
  assert.equal((await standing()).covered_people, 25);

  // 17 people (billed 20): 5 fewer. Warned late (20 June), so it waits 14 days
  await leave(8);
  await day("2027-06-20");
  let all = await checks();
  assert.equal(all[1].act_on, "2027-07-04");
  await day("2027-07-01");
  assert.equal((await checks())[1].status, "warned");
  await day("2027-07-04");
  all = await checks();
  assert.deepEqual([all[1].status, all[1].people, all[1].months, all[1].amount], ["credit", 5, 6, 5 * 45 * 6]);
  await waitForEmail(ownerEmail(), "billingCredit");
  assert.equal((await standing()).pending_credit, 1350);

  // A change that's gone by the date is cleared: up to 25 (5 past 20), warned, back down
  await hire(8);
  await day("2027-09-20");
  assert.equal((await checks())[2].status, "warned");
  await leave(8);
  await day("2027-10-04");
  assert.equal((await checks())[2].status, "cleared");
});

test("credits come off next year's invoice, and go back if it's voided", async () => {
  const draft = ok(await asAdmin(`query ($c: ID!) { adminInvoiceDraft(company_id: $c) { period_start credit_amount amount subtotal } }`, { c: acme.company.id })).adminInvoiceDraft;
  assert.equal(draft.period_start, "2028-01-01", "after the year's invoice, not the top-up");
  assert.equal(draft.credit_amount, 1350);
  assert.equal(draft.amount, draft.subtotal - 1350);

  const MAKE = `mutation ($c: ID!) { adminCreateInvoice(company_id: $c, period_start: "2028-01-01", free_months: 0) { id credit_amount } }`;
  const inv = ok(await asAdmin(MAKE, { c: acme.company.id })).adminCreateInvoice;
  assert.equal(inv.credit_amount, 1350);
  assert.equal((await asAcme(() => billing.standing("2027-01-02"))).pending_credit, 0);

  ok(await asAdmin(`mutation ($id: ID!) { adminVoidInvoice(id: $id) { id } }`, { id: inv.id }));
  assert.equal((await asAcme(() => billing.standing("2027-01-02"))).pending_credit, 1350);

  // The company sees where it stands
  const mine = ok(await api.gql(`query { companyBilling { active_people covered_people pending_credit min_people min_percent } }`, {}, acme.owner.access_token)).companyBilling;
  assert.equal(mine.pending_credit, 1350);
  assert.equal(mine.min_people, 5);
});

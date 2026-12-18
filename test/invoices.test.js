const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");
const invoices = require("../src/helpers/invoices");

let api;
let acme;
let other;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const asAdmin = (query, vars) => api.gql(query, vars, adminToken);
const I = "id number status overdue company_name bill_to_email plan price active_people billed_people months free_months discount_percent subtotal free_amount discount_amount amount period_start period_end issued_on due_on sent_to paid_on payment_reference void_reason";
const CREATE = `mutation ($c: ID!, $s: String!, $f: Int, $send: Boolean, $to: String, $n: String) {
  adminCreateInvoice(company_id: $c, period_start: $s, free_months: $f, send: $send, to: $to, note: $n) { ${I} } }`;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
  other = await companyWithStaff(api, { name: "Other", staff: 0 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
  // Growth, with a pilot's first 3 months of 2027 free
  ok(await asAdmin(`mutation ($c: ID!) { adminSetPlan(company_id: $c, plan: "growth", free_until: "2027-03-31") { id } }`, { c: acme.company.id }));
});

after(async () => {
  await api.close();
});

test("a year's amount: at least 20 people, less free months and the volume discount", () => {
  const t = invoices.terms({ plan: "growth", active_people: 2, free_until: "2027-03-31" }, { periodStart: "2027-01-01" });
  assert.equal(t.billed_people, 20);
  assert.equal(t.free_months, 3, "January to March start on or before free_until");
  assert.equal(t.subtotal, 20 * 30 * 12);
  assert.equal(t.amount, 20 * 30 * 9);
  assert.equal(t.period_end, "2027-12-31");

  const big = invoices.terms({ plan: "complete", active_people: 120 }, { periodStart: "2027-02-01" });
  assert.equal(big.discount_percent, 10);
  assert.equal(big.amount, 120 * 45 * 12 * 0.9);
  assert.equal(invoices.terms({ plan: "starter", active_people: 300 }, { periodStart: "2027-02-01" }).discount_percent, 20);
  assert.throws(() => invoices.terms({ plan: "starter", active_people: 3 }, { periodStart: "2027-02-01", freeMonths: 13 }));
});

test("the team invoices a company and emails it the PDF; the company sees it", async () => {
  const draft = ok(await asAdmin(`query ($c: ID!) { adminInvoiceDraft(company_id: $c, period_start: "2027-01-01") { free_months amount } }`, { c: acme.company.id }));
  assert.deepEqual({ ...draft.adminInvoiceDraft }, { free_months: 3, amount: 5400 });

  const inv = ok(await asAdmin(CREATE, { c: acme.company.id, s: "2027-01-01", send: true, n: "Pilot: first 3 months free" })).adminCreateInvoice;
  assert.match(inv.number, /^SF-\d{4}-\d{4}$/);
  assert.equal(inv.amount, 5400);
  assert.equal(inv.status, "unpaid");
  assert.equal(inv.bill_to_email, acme.owner.user.email);
  assert.equal(inv.sent_to, acme.owner.user.email);

  const mail = await waitForEmail(acme.owner.user.email, "invoice");
  assert.equal(mail.vars.amount, "GH₵5,400");
  assert.equal(mail.attachments[0].contentType, "application/pdf");
  assert.equal(mail.replyTo, process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app", "replies reach the StaFlow team");
  assert.equal(mail.attachments[0].content.subarray(0, 4).toString(), "%PDF");

  // The same year twice isn't allowed
  assert.match(err(await asAdmin(CREATE, { c: acme.company.id, s: "2027-06-01" })), /already covers part of those months/);
  // The next draft starts after it
  const next = ok(await asAdmin(`query ($c: ID!) { adminInvoiceDraft(company_id: $c) { period_start } }`, { c: acme.company.id }));
  assert.equal(next.adminInvoiceDraft.period_start, "2028-01-01");

  // The owner sees it and its PDF; staff and other companies don't
  const mine = ok(await api.gql(`query { companyInvoices { id number amount status } }`, {}, acme.owner.access_token)).companyInvoices;
  assert.deepEqual(mine.map((i) => i.number), [inv.number]);
  const pdf = ok(await api.gql(`query ($id: ID!) { companyInvoicePdf(id: $id) }`, { id: inv.id }, acme.owner.access_token)).companyInvoicePdf;
  assert.equal(Buffer.from(pdf, "base64").subarray(0, 4).toString(), "%PDF");
  assert.match(err(await api.gql(`query { companyInvoices { id } }`, {}, acme.staff[0].access_token)), /permission/);
  assert.deepEqual(ok(await api.gql(`query { companyInvoices { id } }`, {}, other.owner.access_token)).companyInvoices, []);
  assert.equal(err(await api.gql(`query ($id: ID!) { companyInvoicePdf(id: $id) }`, { id: inv.id }, other.owner.access_token)), "Invoice not found");
  // Admin-only fields stay admin-only
  assert.equal(err(await api.gql(`query { adminInvoices { id } }`, {}, acme.owner.access_token)), "Please sign in to the admin portal");
});

test("paid, unpaid and void", async () => {
  const [inv] = ok(await asAdmin(`query ($c: ID!) { adminInvoices(company_id: $c) { ${I} } }`, { c: acme.company.id })).adminInvoices;
  const PAID = `mutation ($id: ID!, $on: String, $r: String) { adminMarkInvoicePaid(id: $id, paid_on: $on, reference: $r) { ${I} } }`;
  const VOID = `mutation ($id: ID!) { adminVoidInvoice(id: $id, reason: "Wrong year") { ${I} } }`;

  assert.equal(err(await asAdmin(PAID, { id: inv.id, on: "2099-01-01" })), "That's in the future");
  const paid = ok(await asAdmin(PAID, { id: inv.id, on: "2026-12-01", r: "MoMo 12345" })).adminMarkInvoicePaid;
  assert.deepEqual([paid.status, paid.paid_on, paid.payment_reference], ["paid", "2026-12-01", "MoMo 12345"]);
  assert.match(err(await asAdmin(VOID, { id: inv.id })), /is paid/);

  ok(await asAdmin(`mutation ($id: ID!) { adminMarkInvoiceUnpaid(id: $id) { id } }`, { id: inv.id }));
  const voided = ok(await asAdmin(VOID, { id: inv.id })).adminVoidInvoice;
  assert.deepEqual([voided.status, voided.void_reason], ["void", "Wrong year"]);
  assert.equal(err(await asAdmin(`mutation ($id: ID!) { adminSendInvoice(id: $id) { id } }`, { id: inv.id })), "That invoice was voided");

  // A voided year can be invoiced again
  const again = ok(await asAdmin(CREATE, { c: acme.company.id, s: "2027-01-01", f: 0 })).adminCreateInvoice;
  assert.equal(again.amount, 20 * 30 * 12);
  const all = ok(await asAdmin(`query { adminInvoices { number status } }`)).adminInvoices;
  assert.equal(all.length, 2);
});

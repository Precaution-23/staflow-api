const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");

let api;
let acme;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const fields = (res) => Object.fromEntries((res.errors?.[0]?.extensions?.fields ?? []).map((f) => [f.field, f.message]));
const asAdmin = (query, vars) => api.gql(query, vars, adminToken);
const P = "bank_name bank_account_name bank_account_number bank_branch bank_swift momo_network momo_number momo_name billing_email billing_phone note has_bank has_momo updated_by_name contact_email sections { title lines { label value } }";
const SAVE = `mutation ($i: PaymentDetailsInput!) { adminSavePaymentDetails(input: $i) { ${P} } }`;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
});

after(async () => {
  await api.close();
});

test("nothing set: invoices say to email for the details", async () => {
  const d = ok(await asAdmin(`{ adminPaymentDetails { ${P} } }`)).adminPaymentDetails;
  assert.equal(d.has_bank, false);
  assert.equal(d.has_momo, false);
  assert.ok(d.contact_email, "falls back to the team's email");
});

test("the team saves bank and Mobile Money details, checked", async () => {
  assert.equal(fields(await asAdmin(SAVE, { i: {} })).bank_name, "Give bank details, Mobile Money details or both");
  const half = fields(await asAdmin(SAVE, { i: { bank_name: "Ecobank", momo_number: "12345" } }));
  assert.equal(half.bank_account_number, "Give the account number");
  assert.equal(half.momo_network, "Choose the network");
  assert.equal(half.momo_number, "Use a Ghana number like 024 123 4567");
  assert.equal(fields(await asAdmin(SAVE, { i: { bank_name: "Ecobank", bank_account_name: "StaFlow Ltd", bank_account_number: "ABC" } })).bank_account_number, "Use digits only (spaces and dashes are fine)");

  const d = ok(
    await asAdmin(SAVE, {
      i: {
        bank_name: " Ecobank Ghana ",
        bank_branch: "Ring Road Central",
        bank_account_name: "StaFlow Ltd",
        bank_account_number: "1441 0000 1234 5",
        bank_swift: "ecocghac",
        momo_network: "MTN MoMo",
        momo_number: "024 123 4567",
        momo_name: "StaFlow Ltd",
        billing_email: "Billing@StaFlow.test",
        note: "Payments are checked within one working day.",
      },
    }),
  ).adminSavePaymentDetails;
  assert.equal(d.bank_name, "Ecobank Ghana");
  assert.equal(d.bank_swift, "ECOCGHAC");
  assert.equal(d.billing_email, "billing@staflow.test");
  assert.equal(d.contact_email, "billing@staflow.test");
  assert.equal(d.updated_by_name, "Kojo Admin");
  assert.deepEqual(
    d.sections.map((s) => s.title),
    ["Bank transfer", "Mobile Money"],
  );
  assert.deepEqual(d.sections[0].lines[0], { label: "Bank", value: "Ecobank Ghana, Ring Road Central" });

  // Companies can't change them
  assert.match((await api.gql(SAVE, { i: { momo_network: "MTN MoMo", momo_number: "0241234567", momo_name: "Me" } }, acme.owner.access_token)).errors[0].message, /admin portal/);
});

test("the owner sees how to pay; staff don't; the invoice email carries it", async () => {
  const mine = ok(await api.gql(`{ paymentDetails { ${P} } }`, {}, acme.owner.access_token)).paymentDetails;
  assert.equal(mine.bank_account_number, "1441 0000 1234 5");
  assert.match((await api.gql(`{ paymentDetails { bank_name } }`, {}, acme.staff[0].access_token)).errors[0].message, /permission/);

  const inv = ok(
    await asAdmin(`mutation ($c: ID!) { adminCreateInvoice(company_id: $c, period_start: "2027-01-01", months: 3, free_months: 0, send: true) { number } }`, { c: acme.company.id }),
  ).adminCreateInvoice;
  const mail = await waitForEmail(acme.owner.user.email, "invoice");
  assert.match(mail.html, /1441 0000 1234 5/);
  assert.match(mail.html, /024 123 4567/);
  assert.match(mail.html, new RegExp(`<strong>${inv.number}</strong> as the payment reference`));
  assert.equal(mail.replyTo, "billing@staflow.test");
});

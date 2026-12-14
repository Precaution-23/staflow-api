const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { models, sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");
const tenancy = require("../src/utils/tenancy");
const payroll = require("../src/helpers/payroll");
const { PAYE_2026, SSNIT_2026 } = require("../database/migrations/20261230100000-payroll");

let api;
let acme;
let other;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const asAdmin = (query, vars) => api.gql(query, vars, adminToken);

const B = `basic allowances non_taxable_allowances gross ssnit_base employee_ssnit employer_ssnit tier1 tier2 tax_relief taxable paye deductions net employer_cost paye_from ssnit_from paye_bands { from to rate taxed tax } lines { name amount }`;
const calc = (input, token = owner()) => api.gql(`query ($i: PayCalcInput!) { payrollCalculate(input: $i) { ${B} } }`, { i: input }, token);
const P = `user { id } details { on_payroll pays_ssnit payment_method momo_number } profile { national_id_number social_security_number bank_name account_number } basic issues ready pay_items { id amount item { name } }`;
const personOf = (u) => api.gql(`query ($u: ID!) { payrollPerson(user_id: $u) { ${P} } }`, { u }, owner());
const saveDetails = (u, input) => api.gql(`mutation ($u: ID!, $i: PayrollDetailsInput!) { savePayrollDetails(user_id: $u, input: $i) { ${P} } }`, { u, i: input }, owner());
const saveItem = (input, id) => api.gql(`mutation ($id: ID, $i: PayItemInput!) { savePayItem(id: $id, input: $i) { id name kind taxable reduces_tax amount_type default_amount active } }`, { id, i: input }, owner());
const give = (u, item, amount) => api.gql(`mutation ($u: ID!, $p: ID!, $a: Float) { setPayrollPayItem(user_id: $u, pay_item_id: $p, amount: $a) { ${P} } }`, { u, p: item, a: amount }, owner());

before(async () => {
  await resetDb();
  // The tables the migration seeds (resetDb empties them)
  await models.TaxTable.bulkCreate([
    { kind: "paye", effective_from: "2026-09-01", data: PAYE_2026 },
    { kind: "ssnit", effective_from: "2026-09-01", data: SSNIT_2026 },
  ]);
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 2 });
  other = await companyWithStaff(api, { name: "Other", staff: 0 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("PAYE follows GRA's bands and SSNIT stops at the ceiling", () => {
  const tables = { paye: { data: PAYE_2026, effective_from: "2026-09-01" }, ssnit: { data: SSNIT_2026, effective_from: "2026-09-01" } };
  assert.equal(payroll.paye(588, PAYE_2026.bands).total, 0);
  assert.equal(payroll.paye(3668, PAYE_2026.bands).total, 521.5);
  assert.equal(payroll.paye(50000, PAYE_2026.bands).total, 13621.1);

  const mid = payroll.calculate({ basic: 5000, items: [] }, tables);
  assert.deepEqual(
    [mid.employee_ssnit, mid.employer_ssnit, mid.tier1, mid.tier2, mid.taxable, mid.paye, mid.net, mid.employer_cost],
    [275, 650, 675, 250, 4725, 785.75, 3939.25, 5650],
  );

  const high = payroll.calculate({ basic: 80000, items: [] }, tables);
  assert.equal(high.ssnit_base, 69000);
  assert.equal(high.employee_ssnit, 3795);
  assert.equal(high.paye, 22792.85);
  assert.equal(high.net, 53412.15);
  assert.equal(high.paye_bands.at(-1).rate, 35);
  assert.equal(high.paye_bands.at(-1).to, null);

  const noSsnit = payroll.calculate({ basic: 5000, pays_ssnit: false, items: [] }, tables);
  assert.equal(noSsnit.employee_ssnit, 0);
  assert.equal(noSsnit.taxable, 5000);
});

test("the calculator: tax-free allowances, percent items and deductions that reduce tax", async () => {
  assert.match(err(await calc({ basic: 5000 }, as(0))), /permission/);
  const r = ok(
    await calc({
      basic: 5000,
      items: [
        { name: "Transport", kind: "allowance", taxable: false, amount: 500 },
        { name: "Housing", kind: "allowance", amount_type: "percent", amount: 10 },
        { name: "Tier 3", kind: "deduction", reduces_tax: true, amount: 250 },
        { name: "Welfare", kind: "deduction", amount: 100 },
      ],
    }),
  ).payrollCalculate;
  assert.deepEqual([r.gross, r.non_taxable_allowances, r.tax_relief, r.taxable, r.paye, r.deductions, r.net], [6000, 500, 250, 4975, 848.25, 350, 4526.75]);
  assert.equal(r.lines.find((l) => l.name === "Housing").amount, 500);
  assert.equal(r.paye_from, "2026-09-01");
  assert.match(err(await calc({ basic: -1 })), /basic salary/);
  assert.match(err(await calc({ basic: 100, items: [{ kind: "allowance", amount_type: "percent", amount: 120 }] })), /more than 100/);
  assert.match(err(await calc({ basic: 100, date: "2026-01-01" })), /no PAYE rates for 2026-01-01/);
});

test("the StaFlow team keeps the tax tables; companies only read them", async () => {
  const T = `id kind effective_from data note admin_name`;
  const save = (input, id) => asAdmin(`mutation ($id: ID, $i: TaxTableInput!) { adminSaveTaxTable(id: $id, input: $i) { ${T} } }`, { id, i: input });
  assert.equal(err(await api.gql(`query { adminTaxTables { id } }`, {}, owner())), "Please sign in to the admin portal");
  assert.equal(ok(await asAdmin(`query { adminTaxTables { ${T} } }`)).adminTaxTables.length, 2);

  assert.match(err(await save({ kind: "ssnit", effective_from: "2027-01-01", data: { ...SSNIT_2026, tier2_rate: 6 } })), /add up/);
  assert.match(err(await save({ kind: "paye", effective_from: "2027-01-01", data: { bands: [{ width: 100, rate: 0 }, { rate: 140 }] } })), /0 to 100/);
  assert.match(err(await save({ kind: "paye", effective_from: "2026-09-01", data: PAYE_2026 })), /already PAYE rates/);

  // A higher ceiling from 2027: the calculator uses it from that date
  const next = ok(await save({ kind: "ssnit", effective_from: "2027-01-01", data: { ...SSNIT_2026, ceiling: 80000 }, note: "New ceiling" })).adminSaveTaxTable;
  assert.equal(next.admin_name, "Kojo Admin");
  assert.equal(ok(await calc({ basic: 80000, date: "2026-12-31" })).payrollCalculate.ssnit_base, 69000);
  const later = ok(await calc({ basic: 80000, date: "2027-02-01" })).payrollCalculate;
  assert.equal(later.ssnit_base, 80000);
  assert.equal(later.ssnit_from, "2027-01-01");

  const inForce = ok(await api.gql(`query { payrollTaxTables(date: "2027-03-01") { date paye { effective_from } ssnit { effective_from data } } }`, {}, owner())).payrollTaxTables;
  assert.equal(inForce.ssnit.effective_from, "2027-01-01");

  ok(await asAdmin(`mutation ($id: ID!) { adminDeleteTaxTable(id: $id) }`, { id: next.id }));
  const paye = ok(await asAdmin(`query { adminTaxTables { id kind } }`)).adminTaxTables.find((t) => t.kind === "paye");
  assert.match(err(await asAdmin(`mutation ($id: ID!) { adminDeleteTaxTable(id: $id) }`, { id: paye.id })), /only one/);
});

test("pay items: allowances and deductions, checked, archived rather than deleted", async () => {
  assert.match(err(await api.gql(`query { payItems { id } }`, {}, as(0))), /permission/);
  const transport = ok(await saveItem({ name: "Transport", kind: "allowance", taxable: false, default_amount: 400 })).savePayItem;
  assert.equal(transport.taxable, false);
  assert.match(err(await saveItem({ name: "transport", kind: "deduction" })), /already an item/);
  assert.match(err(await saveItem({ name: "Housing", kind: "allowance", amount_type: "percent", default_amount: 150 })), /more than 100/);
  const tier3 = ok(await saveItem({ name: "Tier 3 pension", kind: "deduction", reduces_tax: true, taxable: false, amount_type: "percent", default_amount: 5 })).savePayItem;
  assert.equal(tier3.taxable, true, "only allowances can be tax-free");
  assert.equal(tier3.reduces_tax, true);
  ok(await saveItem({ active: false }, tier3.id));
  const items = ok(await api.gql(`query { payItems { name active } }`, {}, owner())).payItems;
  assert.deepEqual(items.map((i) => [i.name, i.active]), [["Transport", true], ["Tier 3 pension", false]]);

  // Another company doesn't see them
  assert.equal(ok(await api.gql(`query { payItems { id } }`, {}, other.owner.access_token)).payItems.length, 0);
});

test("people on payroll: what's missing, details saved, items given, and their month worked out", async () => {
  const kofi = idOf(0);
  let p = ok(await personOf(kofi)).payrollPerson;
  assert.equal(p.ready, false);
  assert.deepEqual(p.issues, ["No pay recorded in Pay and benefits", "No Ghana Card number", "No SSNIT number", "No bank account"]);
  assert.match(err(await api.gql(`query ($u: ID!) { payrollPreview(user_id: $u) { net } }`, { u: kofi }, owner())), /monthly salary in GHS/);

  ok(await api.gql(`mutation ($i: CompensationInput!) { recordCompensation(input: $i) { id } }`, { i: { user_id: kofi, pay_schedule: "salary", pay_type: "full_time", pay_per: "month", overtime_status: "exempt", pay_rate: 5000, effective_date: "2026-01-01" } }, owner()));
  assert.match(err(await saveDetails(kofi, { payment_method: "cheque" })), /bank, mobile money or cash/);
  assert.match(err(await saveDetails(kofi, { payment_method: "mobile_money", momo_number: "call me" })), /phone number/);
  p = ok(await saveDetails(kofi, { national_id_number: "GHA-123456789-0", social_security_number: "C012345678901", payment_method: "mobile_money" })).savePayrollDetails;
  assert.equal(p.basic, 5000);
  assert.deepEqual(p.issues, ["No mobile money number"]);
  p = ok(await saveDetails(kofi, { momo_number: "024 123 4567" })).savePayrollDetails;
  assert.equal(p.ready, true);

  // The IDs went on Kofi's profile
  const profile = await tenancy.runAs({ companyId: acme.company.id }, () => models.EmployeeProfile.findOne({ where: { user_id: kofi } }));
  assert.equal(profile.social_security_number, "C012345678901");

  // Items: the default amount unless one is given
  const items = ok(await api.gql(`query { payItems { id name } }`, {}, owner())).payItems;
  const transport = items.find((i) => i.name === "Transport");
  p = ok(await give(kofi, transport.id, null)).setPayrollPayItem;
  assert.equal(p.pay_items[0].amount, 400);
  p = ok(await give(kofi, transport.id, 500)).setPayrollPayItem;
  assert.equal(p.pay_items.length, 1);
  assert.equal(p.pay_items[0].amount, 500);
  const archived = items.find((i) => i.name === "Tier 3 pension");
  assert.match(err(await give(kofi, archived.id, 5)), /archived/);

  const preview = ok(await api.gql(`query ($u: ID!) { payrollPreview(user_id: $u) { gross taxable paye net } }`, { u: kofi }, owner())).payrollPreview;
  assert.deepEqual(preview, { gross: 5500, taxable: 4725, paye: 785.75, net: 4439.25 });

  p = ok(await api.gql(`mutation ($id: ID!) { removePayrollPayItem(id: $id) { ${P} } }`, { id: p.pay_items[0].id }, owner())).removePayrollPayItem;
  assert.equal(p.pay_items.length, 0);

  // Off payroll: nothing is missing
  p = ok(await saveDetails(idOf(1), { on_payroll: false })).savePayrollDetails;
  assert.deepEqual([p.details.on_payroll, p.ready, p.issues.length], [false, true, 0]);

  const list = ok(await api.gql(`query { payrollPeople { user { id } ready } }`, {}, owner())).payrollPeople;
  assert.equal(list.length, 3);
  assert.match(err(await api.gql(`query { payrollPeople { ready } }`, {}, as(0))), /permission/);
  assert.match(err(await api.gql(`query ($u: ID!) { payrollPerson(user_id: $u) { ready } }`, { u: kofi }, other.owner.access_token)), /not found/);
});

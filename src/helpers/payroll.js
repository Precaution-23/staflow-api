// 👉 Payroll basics (Ghana), step 1: tax tables, payroll details, pay
// items and the calculator. See the payroll migration for the tables.
//
// The StaFlow team keeps the PAYE bands and SSNIT rates in the admin
// portal, each in force from a date. HR (payroll.manage) says who's on
// payroll and how they're paid, keeps the allowances and deductions, and
// gives them to people. Basic salary is the person's current pay from Pay
// and benefits; their Ghana Card, SSNIT number and bank details are on
// their profile.
//
// How a month's pay is worked out (calculate):
//   gross       = basic + allowances (a percent item is a percent of basic)
//   SSNIT       = on basic, up to the ceiling: employee 5.5%, employer 13%;
//                 the 18.5% splits into Tier 1 (13.5%) and Tier 2 (5%)
//   taxable     = gross − non-taxable allowances − employee SSNIT
//                 − deductions that reduce tax
//   PAYE        = GRA's monthly bands on taxable
//   net         = gross − employee SSNIT − PAYE − deductions
//   employer    = gross + employer SSNIT
const moment = require("moment");
const { Op } = require("sequelize");
const { models, sequelize } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const pay = require("./pay");
const { asPage } = require("./peoplePage");
const { todayIn } = require("./attendance");

const { TaxTable, PayrollPerson, PayItem, UserPayItem, User, EmployeeProfile, Compensation } = models;

const KINDS = ["paye", "ssnit"];
const PAYMENT_METHODS = ["bank", "mobile_money", "cash"];
const ITEM_KINDS = ["allowance", "deduction"];
const AMOUNT_TYPES = ["fixed", "percent"];
const DEFAULTS = { on_payroll: true, pays_ssnit: true, payment_method: "bank", momo_network: null, momo_number: null };
// Profile fields HR can fix from Payroll
const PROFILE_FIELDS = ["national_id_number", "social_security_number", "tax_id", "bank_name", "bank_branch", "account_name", "account_number"];

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const text = (v, max) => (blank(v) ? null : `${v}`.trim().substring(0, max));
const isDate = (v) => moment(v, "YYYY-MM-DD", true).isValid();
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const ymd = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));

// ---------------------------------------------------------------------------
// Tax tables
// ---------------------------------------------------------------------------

const rate = (v) => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100;

// Checks a table's data and returns it cleaned
function cleanData(kind, data) {
  if (!data || typeof data !== "object") throw fail("data", "Fill in the table");
  if (kind === "paye") {
    const bands = data.bands ?? [];
    if (bands.length < 2) throw fail("data", "Give at least two bands");
    const out = bands.map((b, i) => {
      const last = i === bands.length - 1;
      if (!rate(b.rate)) throw fail(`data.bands.${i}`, `Band ${i + 1}: the rate must be from 0 to 100`);
      if (last) return { width: null, rate: Number(b.rate) };
      const width = Number(b.width);
      if (!Number.isFinite(width) || width <= 0) throw fail(`data.bands.${i}`, `Band ${i + 1}: enter how much of the pay it covers`);
      return { width: money(width), rate: Number(b.rate) };
    });
    return { bands: out };
  }
  const out = {};
  for (const f of ["employee_rate", "employer_rate", "tier1_rate", "tier2_rate"]) {
    if (!rate(data[f])) throw fail(`data.${f}`, "Rates must be from 0 to 100");
    out[f] = Number(data[f]);
  }
  if (Math.abs(out.tier1_rate + out.tier2_rate - (out.employee_rate + out.employer_rate)) > 0.001) {
    throw fail("data.tier2_rate", "Tier 1 and Tier 2 must add up to the employee and employer rates");
  }
  const ceiling = Number(data.ceiling);
  if (!Number.isFinite(ceiling) || ceiling <= 0) throw fail("data.ceiling", "Enter the most a month that counts for SSNIT");
  out.ceiling = money(ceiling);
  return out;
}

const taxTables = () => TaxTable.findAll({ order: [["kind", "ASC"], ["effective_from", "DESC"]] });

// The PAYE and SSNIT tables in force on a date
async function tablesOn(date) {
  const find = (kind) => TaxTable.findOne({ where: { kind, effective_from: { [Op.lte]: date } }, order: [["effective_from", "DESC"]] });
  const [paye, ssnit] = await Promise.all([find("paye"), find("ssnit")]);
  if (!paye || !ssnit) throw new Error(`StaFlow has no ${!paye ? "PAYE" : "SSNIT"} rates for ${date} yet`);
  return { paye, ssnit };
}

// Adds a table, or changes one when id is sent. Pay runs keep a copy of
// the rates they used, so a change only affects runs worked out after it.
async function saveTaxTable(admin, { id, kind, effective_from, data, note }) {
  const row = id ? await TaxTable.findByPk(id) : null;
  if (id && !row) throw new Error("Tax table not found");
  const k = row?.kind ?? kind;
  if (!KINDS.includes(k)) throw fail("kind", "Choose PAYE or SSNIT");
  const from = effective_from ?? ymd(row?.effective_from);
  if (!isDate(from)) throw fail("effective_from", "Choose the date it starts");
  const clash = await TaxTable.findOne({ where: { kind: k, effective_from: from } });
  if (clash && clash.id !== row?.id) throw fail("effective_from", `There are already ${k === "paye" ? "PAYE" : "SSNIT"} rates from that date`);
  const values = { kind: k, effective_from: from, data: cleanData(k, data ?? row?.data), admin_name: admin.name };
  if (note !== undefined) values.note = text(note, 500);
  return row ? row.update(values) : TaxTable.create(values);
}

async function deleteTaxTable(id) {
  const row = await TaxTable.findByPk(id);
  if (!row) throw new Error("Tax table not found");
  if ((await TaxTable.count({ where: { kind: row.kind } })) < 2) throw new Error("That's the only one of its kind; add another before deleting it");
  await row.destroy();
  return true;
}

// ---------------------------------------------------------------------------
// The calculation
// ---------------------------------------------------------------------------

// PAYE on a monthly taxable amount, with what each band took
function paye(taxable, bands) {
  let left = Math.max(0, taxable);
  let from = 0;
  const out = [];
  for (const b of bands) {
    const width = b.width == null ? Infinity : Number(b.width);
    const part = Math.min(left, width);
    const to = b.width == null ? null : money(from + width);
    out.push({ from: money(from), to, rate: Number(b.rate), taxed: money(part), tax: money((part * b.rate) / 100) });
    left -= part;
    from += width;
    if (left <= 0) break;
  }
  return { total: money(out.reduce((s, b) => s + b.tax, 0)), bands: out };
}

/**
 * Works out a month's pay. input: { basic, pays_ssnit, items: [{ name, kind,
 * taxable, reduces_tax, amount_type, amount }] }; tables from tablesOn.
 */
function calculate(input, tables) {
  const basic = money(input.basic ?? 0);
  const ssnitRates = tables.ssnit.data;
  const lines = (input.items ?? []).map((it) => {
    const amount = money(it.amount_type === "percent" ? (basic * Number(it.amount)) / 100 : Number(it.amount));
    return { name: it.name ?? (it.kind === "allowance" ? "Allowance" : "Deduction"), kind: it.kind, taxable: it.taxable !== false, reduces_tax: !!it.reduces_tax, amount };
  });
  const allowances = lines.filter((l) => l.kind === "allowance");
  const deductions = lines.filter((l) => l.kind === "deduction");
  const sum = (ls) => money(ls.reduce((s, l) => s + l.amount, 0));

  const gross = money(basic + sum(allowances));
  const ssnitBase = input.pays_ssnit === false ? 0 : money(Math.min(basic, ssnitRates.ceiling));
  const pct = (r) => money((ssnitBase * r) / 100);
  const employeeSsnit = pct(ssnitRates.employee_rate);
  const employerSsnit = pct(ssnitRates.employer_rate);
  const tier1 = pct(ssnitRates.tier1_rate);
  const tier2 = money(employeeSsnit + employerSsnit - tier1);
  const nonTaxable = sum(allowances.filter((l) => !l.taxable));
  const relief = sum(deductions.filter((l) => l.reduces_tax));
  const taxable = money(Math.max(0, gross - nonTaxable - employeeSsnit - relief));
  const tax = paye(taxable, tables.paye.data.bands);
  const totalDeductions = sum(deductions);
  return {
    basic,
    allowances: sum(allowances),
    non_taxable_allowances: nonTaxable,
    gross,
    ssnit_base: ssnitBase,
    employee_ssnit: employeeSsnit,
    employer_ssnit: employerSsnit,
    tier1,
    tier2,
    tax_relief: relief,
    taxable,
    paye: tax.total,
    paye_bands: tax.bands,
    deductions: totalDeductions,
    net: money(gross - employeeSsnit - tax.total - totalDeductions),
    employer_cost: money(gross + employerSsnit),
    lines,
    paye_from: ymd(tables.paye.effective_from),
    ssnit_from: ymd(tables.ssnit.effective_from),
  };
}

// Checks the calculator's input (amounts as entered by HR)
function cleanCalcInput(input) {
  const basic = Number(input.basic);
  if (!Number.isFinite(basic) || basic < 0) throw fail("basic", "Enter the basic salary");
  if (basic >= 1e9) throw fail("basic", "That's too large");
  const items = (input.items ?? []).map((it, i) => {
    if (!ITEM_KINDS.includes(it.kind)) throw fail(`items.${i}`, "Choose allowance or deduction");
    const amount = Number(it.amount);
    if (!Number.isFinite(amount) || amount < 0) throw fail(`items.${i}`, "Enter an amount");
    const amount_type = it.amount_type ?? "fixed";
    if (!AMOUNT_TYPES.includes(amount_type)) throw fail(`items.${i}`, "Choose a fixed amount or a percent");
    if (amount_type === "percent" && amount > 100) throw fail(`items.${i}`, "A percent can't be more than 100");
    return { name: text(it.name, 120), kind: it.kind, taxable: it.taxable !== false, reduces_tax: !!it.reduces_tax, amount_type, amount };
  });
  return { basic, pays_ssnit: input.pays_ssnit !== false, items };
}

// ---------------------------------------------------------------------------
// Pay items
// ---------------------------------------------------------------------------

const payItems = () => PayItem.findAll({ order: [["active", "DESC"], ["kind", "ASC"], ["position", "ASC"], ["id", "ASC"]] });

function checkAmount(amount, amountType, field = "default_amount") {
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) throw fail(field, "Enter an amount of 0 or more");
  if (amountType === "percent" && n > 100) throw fail(field, "A percent can't be more than 100");
  if (n >= 1e9) throw fail(field, "That's too large");
  return money(n);
}

/**
 * Adds an allowance or deduction, or changes one. input: name, kind (on
 * create), taxable (allowances), reduces_tax (deductions), amount_type,
 * default_amount, active.
 */
async function savePayItem(id, input) {
  const item = id ? await PayItem.findByPk(id) : null;
  if (id && !item) throw new Error("Pay item not found");
  const name = input.name === undefined ? item?.name : text(input.name, 120);
  if (!name) throw fail("name", "Give it a name");
  const clash = await PayItem.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("name")), name.toLowerCase()) });
  if (clash && clash.id !== item?.id) throw fail("name", `There's already an item called "${clash.name}"`);
  const kind = item?.kind ?? input.kind;
  if (!ITEM_KINDS.includes(kind)) throw fail("kind", "Choose allowance or deduction");
  const amountType = input.amount_type ?? item?.amount_type ?? "fixed";
  if (!AMOUNT_TYPES.includes(amountType)) throw fail("amount_type", "Choose a fixed amount or a percent of basic");
  const values = { name, amount_type: amountType };
  values.default_amount = checkAmount(input.default_amount ?? item?.default_amount ?? 0, amountType);
  // Only allowances can be tax-free; only deductions can reduce tax
  values.taxable = kind === "allowance" ? (input.taxable ?? item?.taxable ?? true) !== false : true;
  values.reduces_tax = kind === "deduction" ? !!(input.reduces_tax ?? item?.reduces_tax ?? false) : false;
  if (input.active !== undefined && input.active !== null) values.active = !!input.active;
  if (item) return item.update(values);
  const position = (await PayItem.max("position")) ?? -1;
  return PayItem.create({ ...values, kind, position: position + 1 });
}

// Gives someone an item, or changes their amount
async function setUserPayItem({ user_id, pay_item_id, amount, note }) {
  const user = blank(user_id) ? null : await User.findByPk(user_id);
  if (!user) throw fail("user_id", "Choose someone");
  const item = blank(pay_item_id) ? null : await PayItem.findByPk(pay_item_id);
  if (!item) throw fail("pay_item_id", "Choose an allowance or deduction");
  const existing = await UserPayItem.findOne({ where: { user_id: user.id, pay_item_id: item.id } });
  if (!item.active && !existing) throw fail("pay_item_id", `${item.name} is archived`);
  const values = { amount: checkAmount(blank(amount) ? item.default_amount : amount, item.amount_type, "amount") };
  if (note !== undefined) values.note = text(note, 500);
  if (existing) return existing.update(values);
  return UserPayItem.create({ ...values, user_id: user.id, pay_item_id: item.id });
}

async function removeUserPayItem(id) {
  const row = await UserPayItem.findByPk(id);
  if (!row) throw new Error("That item isn't given to anyone");
  await row.destroy();
  return true;
}

// ---------------------------------------------------------------------------
// People on payroll
// ---------------------------------------------------------------------------

const detailsOf = (row) => (row ? { ...DEFAULTS, ...row.get({ plain: true }) } : { ...DEFAULTS });

// What's missing before someone can be paid; empty when they're ready
function issuesOf({ details, profile, salary }) {
  if (!details.on_payroll) return [];
  const out = [];
  if (!salary) out.push("No pay recorded in Pay and benefits");
  else {
    if (salary.pay_per !== "month") out.push("Pay isn't a monthly salary");
    if (`${salary.currency}`.toUpperCase() !== "GHS") out.push("Pay isn't in GHS");
  }
  if (!profile?.national_id_number) out.push("No Ghana Card number");
  if (details.pays_ssnit && !profile?.social_security_number) out.push("No SSNIT number");
  if (details.payment_method === "bank" && (!profile?.bank_name || !profile?.account_number)) out.push("No bank account");
  if (details.payment_method === "mobile_money" && !details.momo_number) out.push("No mobile money number");
  return out;
}

// The basic monthly salary, when pay is a monthly GHS salary
const basicOf = (salary) => (salary && salary.pay_per === "month" && `${salary.currency}`.toUpperCase() === "GHS" ? Number(salary.pay_rate) : null);

/**
 * Everyone active (or one person), each with their payroll details,
 * profile IDs and bank, current pay, pay items and what's missing.
 */
async function people({ userId = null } = {}) {
  const where = userId ? { id: userId } : { status: "active" };
  const users = asPage(await User.findAll({ where, order: [["first_name", "ASC"], ["last_name", "ASC"]] }));
  const ids = users.map((u) => u.id);
  if (!ids.length) return [];
  const [rows, profiles, comps, given, items] = await Promise.all([
    PayrollPerson.findAll({ where: { user_id: ids } }),
    EmployeeProfile.findAll({ where: { user_id: ids } }),
    Compensation.findAll({ where: { user_id: ids } }),
    UserPayItem.findAll({ where: { user_id: ids }, order: [["id", "ASC"]] }),
    PayItem.findAll(),
  ]);
  const by = (list, key = "user_id") => {
    const m = new Map();
    for (const r of list) m.set(r[key], [...(m.get(r[key]) ?? []), r]);
    return m;
  };
  const rowBy = by(rows);
  const profileBy = by(profiles);
  const compBy = by(comps);
  const givenBy = by(given);
  const itemBy = new Map(items.map((i) => [i.id, i]));
  return users.map((user) => {
    const details = detailsOf(rowBy.get(user.id)?.[0]);
    const profile = profileBy.get(user.id)?.[0] ?? null;
    const salary = pay.currentAndUpcoming(compBy.get(user.id) ?? []).current;
    const pay_items = (givenBy.get(user.id) ?? []).map((g) => ({ ...g.get({ plain: true }), item: itemBy.get(g.pay_item_id) })).filter((g) => g.item);
    return { user, details, profile, salary, basic: basicOf(salary), pay_items, issues: issuesOf({ details, profile, salary }) };
  });
}

async function person(userId) {
  const [p] = await people({ userId });
  if (!p) throw new Error("Person not found");
  return p;
}

/**
 * Saves someone's payroll details, and the profile fields HR can fix from
 * Payroll (Ghana Card, SSNIT number, TIN, bank).
 */
async function saveDetails(userId, input) {
  const user = await User.findByPk(userId);
  if (!user) throw new Error("Person not found");
  const changes = {};
  for (const f of ["on_payroll", "pays_ssnit"]) if (input[f] !== undefined && input[f] !== null) changes[f] = !!input[f];
  if (input.payment_method !== undefined && input.payment_method !== null) {
    if (!PAYMENT_METHODS.includes(input.payment_method)) throw fail("payment_method", "Choose bank, mobile money or cash");
    changes.payment_method = input.payment_method;
  }
  if (input.momo_network !== undefined) changes.momo_network = text(input.momo_network, 40);
  if (input.momo_number !== undefined) {
    const n = text(input.momo_number, 32);
    if (n && !/^\+?[0-9 ]{9,16}$/.test(n)) throw fail("momo_number", "Enter a phone number");
    changes.momo_number = n;
  }
  const profileChanges = {};
  for (const f of PROFILE_FIELDS) if (input[f] !== undefined) profileChanges[f] = text(input[f], f.startsWith("bank") || f === "account_name" ? 120 : f === "account_number" ? 64 : 32);

  if (Object.keys(changes).length) {
    const row = await PayrollPerson.findOne({ where: { user_id: user.id } });
    if (row) await row.update(changes);
    else await PayrollPerson.create({ ...changes, user_id: user.id });
  }
  if (Object.keys(profileChanges).length) {
    const profile = await EmployeeProfile.forUser(user.id);
    await profile.set(profileChanges).save();
  }
  return person(user.id);
}

// What someone's pay would be this month, with their salary and items
async function preview(ctx, userId) {
  const p = await person(userId);
  if (p.basic == null) throw new Error(`${p.user.fullName()} needs a monthly salary in GHS in Pay and benefits first`);
  const tables = await tablesOn(todayIn(ctx.company));
  const items = p.pay_items.filter((g) => g.item.active).map((g) => ({ name: g.item.name, kind: g.item.kind, taxable: g.item.taxable, reduces_tax: g.item.reduces_tax, amount_type: g.item.amount_type, amount: Number(g.amount) }));
  return calculate({ basic: p.basic, pays_ssnit: p.details.pays_ssnit, items }, tables);
}

module.exports = {
  KINDS,
  PAYMENT_METHODS,
  ITEM_KINDS,
  AMOUNT_TYPES,
  PROFILE_FIELDS,
  taxTables,
  tablesOn,
  saveTaxTable,
  deleteTaxTable,
  paye,
  calculate,
  cleanCalcInput,
  payItems,
  savePayItem,
  setUserPayItem,
  removeUserPayItem,
  people,
  person,
  saveDetails,
  preview,
  issuesOf,
  basicOf,
};

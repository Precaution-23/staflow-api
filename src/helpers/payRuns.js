// 👉 Payroll basics (Ghana), step 2: pay runs. See the pay runs migration.
//
// HR (payroll.manage) starts a run for a month. Everyone on payroll who
// worked some of that month gets a line, with their salary and pay items
// and what they come to (helpers/payroll.js calculate), using the PAYE and
// SSNIT tables in force on the month's last day. The run keeps a copy of
// those tables.
//
// Joiners (their profile's start date) and leavers (the last day of an
// offboarding) are paid for the calendar days they worked: basic and fixed
// allowances are prorated; percent items follow the prorated basic;
// deductions aren't prorated. Attendance doesn't affect pay.
//
// In draft HR can change a line for this month: basic, items (add, change,
// remove, one-offs), leave someone out, add a note. Refresh rebuilds lines
// from people's current details.
//
// Approval makes everyone's payslip (helpers/payslips.js).
//
// Then: draft → review (sent by HR) → approved by HR. If the company names a
// second approver (payroll settings), HR's approval sends it to them and
// theirs approves it. Approved runs are locked. In review either approver
// can send it back to draft with a note. The second approver needn't have
// payroll.manage; they see pay runs, read-only.
const moment = require("moment");
const { Op } = require("sequelize");
const { models, sequelize } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const pay = require("./pay");
const payroll = require("./payroll");

const { PayrollSetting, PayRun, PayRunLine, PayrollPerson, User, EmployeeProfile, Compensation, UserPayItem, PayItem, Onboarding } = models;

const STATUSES = ["draft", "review", "second_approval", "approved"];
const MONEY = ["gross", "employee_ssnit", "employer_ssnit", "tier1", "tier2", "taxable", "paye", "deductions", "net", "employer_cost"];
const DETAIL_FIELDS = ["payment_method", "momo_network", "momo_number", ...payroll.PROFILE_FIELDS];

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const text = (v, max) => (blank(v) ? null : `${v}`.trim().substring(0, max));
const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const ymd = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));
const monthName = (period) => moment(ymd(period), "YYYY-MM-DD").format("MMMM YYYY");

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const settings = () => PayrollSetting.current();

/** input: { second_approver_id } (null: no second approval) */
async function updateSettings(ctx, input) {
  const row = await settings();
  if (input.second_approver_id !== undefined) {
    if (blank(input.second_approver_id)) row.second_approver_id = null;
    else {
      const user = await User.findByPk(input.second_approver_id);
      if (!user || user.status !== "active") throw fail("second_approver_id", "Choose someone with an active account");
      row.second_approver_id = user.id;
    }
  }
  row.updated_by = ctx.user.id;
  return row.save();
}

// Who may look at pay runs: HR, and the second approver
async function canSee(ctx, run = null) {
  if (ctx.can("payroll.manage")) return true;
  if (run && run.second_approver_id === ctx.user.id) return true;
  return (await settings()).second_approver_id === ctx.user.id;
}

async function needSee(ctx, run = null) {
  if (!(await canSee(ctx, run))) throw new Error("You don't have permission to see pay runs");
}

// ---------------------------------------------------------------------------
// Who's paid, and their line
// ---------------------------------------------------------------------------

const monthOf = (period) => {
  const start = moment(ymd(period), "YYYY-MM-DD").startOf("month");
  return { start: start.format("YYYY-MM-DD"), end: start.clone().endOf("month").format("YYYY-MM-DD"), days: start.daysInMonth() };
};

const tablesOf = (run) => ({ paye: run.paye_table, ssnit: run.ssnit_table });

/**
 * Everyone on payroll who worked some of the month (or one person), with
 * what's needed to build their line.
 */
async function payees(month, { userId = null } = {}) {
  const where = userId ? { id: userId } : { status: { [Op.in]: ["active", "disabled"] } };
  const users = await User.findAll({ where, order: [["first_name", "ASC"], ["last_name", "ASC"]] });
  const ids = users.map((u) => u.id);
  if (!ids.length) return [];
  const [rows, profiles, comps, given, items, exits] = await Promise.all([
    PayrollPerson.findAll({ where: { user_id: ids } }),
    EmployeeProfile.findAll({ where: { user_id: ids } }),
    Compensation.findAll({ where: { user_id: ids } }),
    UserPayItem.findAll({ where: { user_id: ids }, order: [["id", "ASC"]] }),
    PayItem.findAll(),
    Onboarding.findAll({ where: { user_id: ids, kind: "offboarding", status: { [Op.ne]: "cancelled" } }, order: [["start_date", "DESC"]] }),
  ]);
  const first = (list) => new Map([...list].reverse().map((r) => [r.user_id, r]));
  const all = (list) => {
    const m = new Map();
    for (const r of list) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r]);
    return m;
  };
  const rowBy = first(rows);
  const profileBy = first(profiles);
  const exitBy = first(exits);
  const compBy = all(comps);
  const givenBy = all(given);
  const itemBy = new Map(items.map((i) => [i.id, i]));

  const out = [];
  for (const user of users) {
    if (user.status === "invited") continue;
    const details = { on_payroll: true, pays_ssnit: true, payment_method: "bank", momo_network: null, momo_number: null, ...(rowBy.get(user.id)?.get({ plain: true }) ?? {}) };
    if (!details.on_payroll) continue;
    const profile = profileBy.get(user.id) ?? null;
    const startDate = ymd(profile?.start_date);
    const lastDay = ymd(exitBy.get(user.id)?.start_date);
    // Turned off with no leaving date: not paid
    if (user.status === "disabled" && !lastDay) continue;
    if (startDate && startDate > month.end) continue;
    if (lastDay && lastDay < month.start) continue;
    const from = startDate && startDate > month.start ? startDate : month.start;
    const to = lastDay && lastDay < month.end ? lastDay : month.end;
    const salary = pay.currentAndUpcoming(compBy.get(user.id) ?? [], month.end).current;
    const payItems = (givenBy.get(user.id) ?? []).map((g) => ({ given: g, item: itemBy.get(g.pay_item_id) })).filter((g) => g.item?.active);
    out.push({
      user,
      details,
      profile,
      salary,
      start_date: startDate,
      last_day: lastDay,
      days_paid: moment(to).diff(moment(from), "days") + 1,
      payItems,
      issues: payroll.issuesOf({ details, profile, salary }),
    });
  }
  return out;
}

// How they're paid and their IDs, as they are now
function detailsSnapshot(p) {
  const out = {
    name: p.user.fullName(),
    first_name: p.user.first_name,
    last_name: p.user.last_name,
    employee_number: p.user.employee_number ?? null,
    job_title: p.profile?.job_title ?? null,
    start_date: p.start_date,
    last_day: p.last_day,
  };
  for (const f of DETAIL_FIELDS) out[f] = p.details[f] ?? p.profile?.[f] ?? null;
  return out;
}

// Works out a line's amounts from its basic and items, with the run's tables
function workOut(values, run) {
  if (values.basic == null) {
    return { ...values, basic: 0, breakdown: null, ...Object.fromEntries(MONEY.map((m) => [m, 0])) };
  }
  const b = payroll.calculate({ basic: values.basic, pays_ssnit: values.pays_ssnit, items: values.items }, tablesOf(run));
  return { ...values, basic: b.basic, breakdown: b, ...Object.fromEntries(MONEY.map((m) => [m, b[m]])) };
}

// A fresh line for someone, from their current details
function buildLine(p, run, month) {
  const factor = p.days_paid / month.days;
  const monthly = payroll.basicOf(p.salary);
  const items = p.payItems.map(({ given, item }) => {
    const prorate = item.kind === "allowance" && item.amount_type === "fixed";
    const amount = Number(given.amount);
    return {
      pay_item_id: item.id,
      name: item.name,
      kind: item.kind,
      taxable: item.taxable,
      reduces_tax: item.reduces_tax,
      amount_type: item.amount_type,
      amount: prorate ? money(amount * factor) : amount,
    };
  });
  return workOut(
    {
      pay_run_id: run.id,
      user_id: p.user.id,
      included: true,
      days_paid: p.days_paid,
      days_in_month: month.days,
      monthly_basic: monthly,
      basic: monthly == null ? null : money(monthly * factor),
      pays_ssnit: p.details.pays_ssnit,
      items,
      details: detailsSnapshot(p),
      issues: p.issues,
      edited: false,
      note: null,
    },
    run,
  );
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

const runs = () => PayRun.findAll({ order: [["period", "DESC"]] });

async function findRun(id, options = {}) {
  const run = blank(id) ? null : await PayRun.findByPk(id, options);
  if (!run) throw new Error("Pay run not found");
  return run;
}

async function run(ctx, id) {
  const r = await findRun(id);
  await needSee(ctx, r);
  return r;
}

const lines = (runId) =>
  PayRunLine.findAll({
    where: { pay_run_id: runId },
    include: [{ model: User, as: "user" }],
    order: [[{ model: User, as: "user" }, "first_name", "ASC"], [{ model: User, as: "user" }, "last_name", "ASC"]],
  });

// Totals of the lines paid, for each run id
async function totalsFor(runIds) {
  const rows = runIds.length ? await PayRunLine.findAll({ where: { pay_run_id: runIds } }) : [];
  const out = new Map(runIds.map((id) => [id, { people: 0, left_out: 0, warnings: 0, not_worked_out: 0, ...Object.fromEntries(MONEY.map((m) => [m, 0])) }]));
  for (const l of rows) {
    const t = out.get(l.pay_run_id);
    if (!l.included) {
      t.left_out += 1;
      continue;
    }
    t.people += 1;
    if (l.issues?.length) t.warnings += 1;
    if (!l.breakdown) t.not_worked_out += 1;
    for (const m of MONEY) t[m] = money(t[m] + Number(l[m]));
  }
  return out;
}

const event = (ctx, action, note = null) => ({ at: new Date().toISOString(), user_id: ctx.user.id, name: ctx.user.fullName(), action, note });

const needDraft = (r) => {
  if (r.status !== "draft") throw new Error(r.status === "approved" ? "This pay run is approved and locked" : "Send it back to draft to change it");
};

function checkPayDate(payDate, month) {
  if (!moment(`${payDate ?? ""}`, "YYYY-MM-DD", true).isValid()) throw fail("pay_date", "Choose the pay date");
  const latest = moment(month.end).add(1, "month").format("YYYY-MM-DD");
  if (payDate < month.start || payDate > latest) throw fail("pay_date", "The pay date must be in the month or the month after");
  return payDate;
}

// Puts lines in a run for everyone who's paid that month
async function fill(r, month, transaction) {
  const people = await payees(month);
  if (!people.length) throw fail("period", `Nobody on payroll worked in ${monthName(r.period)}`);
  await PayRunLine.bulkCreate(people.map((p) => buildLine(p, r, month)), { transaction });
}

/** input: { period: "YYYY-MM", pay_date }. Returns the run. */
async function startRun(ctx, input) {
  ctx.need("payroll.manage", "run payroll");
  if (!/^\d{4}-\d{2}$/.test(`${input.period ?? ""}`) || !moment(`${input.period}-01`, "YYYY-MM-DD", true).isValid()) throw fail("period", "Choose the month");
  const month = monthOf(`${input.period}-01`);
  const latest = moment().add(1, "month").startOf("month").format("YYYY-MM-DD");
  if (month.start > latest) throw fail("period", "You can start a run for next month at the earliest");
  if (await PayRun.findOne({ where: { period: month.start } })) throw fail("period", `There's already a pay run for ${monthName(month.start)}`);
  const payDate = checkPayDate(blank(input.pay_date) ? month.end : input.pay_date, month);
  const tables = await payroll.tablesOn(month.end).catch((e) => {
    throw fail("period", e.message);
  });
  const snap = (t) => ({ effective_from: ymd(t.effective_from), data: t.data });
  return sequelize.transaction(async (transaction) => {
    const r = await PayRun.create(
      { period: month.start, pay_date: payDate, paye_table: snap(tables.paye), ssnit_table: snap(tables.ssnit), created_by: ctx.user.id, history: [event(ctx, "started")] },
      { transaction },
    );
    await fill(r, month, transaction);
    return r;
  });
}

/**
 * Rebuilds a draft run from people's current details and today's tax
 * tables: one person's line when userId is sent (also adds them if they're
 * missing), else every line (changes made in the run are lost).
 */
async function refreshRun(ctx, id, userId = null) {
  ctx.need("payroll.manage", "run payroll");
  const r = await findRun(id);
  needDraft(r);
  const month = monthOf(r.period);
  return sequelize.transaction(async (transaction) => {
    if (userId) {
      const [p] = await payees(month, { userId });
      await PayRunLine.destroy({ where: { pay_run_id: r.id, user_id: userId }, transaction });
      if (p) await PayRunLine.create(buildLine(p, r, month), { transaction });
      return r;
    }
    const tables = await payroll.tablesOn(month.end);
    r.paye_table = { effective_from: ymd(tables.paye.effective_from), data: tables.paye.data };
    r.ssnit_table = { effective_from: ymd(tables.ssnit.effective_from), data: tables.ssnit.data };
    r.history = [...r.history, event(ctx, "refreshed")];
    await r.save({ transaction });
    await PayRunLine.destroy({ where: { pay_run_id: r.id }, transaction });
    await fill(r, month, transaction);
    return r;
  });
}

/** input: { pay_date } */
async function updateRun(ctx, id, input) {
  ctx.need("payroll.manage", "run payroll");
  const r = await findRun(id);
  needDraft(r);
  if (input.pay_date !== undefined) r.pay_date = checkPayDate(input.pay_date, monthOf(r.period));
  return r.save();
}

/**
 * Changes someone's pay for this run. input: { included, basic, items,
 * note }; items as the calculator takes them, with pay_item_id kept.
 */
async function saveLine(ctx, lineId, input) {
  ctx.need("payroll.manage", "run payroll");
  const line = blank(lineId) ? null : await PayRunLine.findByPk(lineId);
  if (!line) throw new Error("That person isn't in the pay run");
  const r = await findRun(line.pay_run_id);
  needDraft(r);
  const values = { basic: line.breakdown ? Number(line.basic) : null, pays_ssnit: line.pays_ssnit, items: line.items, included: line.included, note: line.note };
  if (input.included !== undefined && input.included !== null) values.included = !!input.included;
  if (input.note !== undefined) values.note = text(input.note, 500);
  if (input.basic !== undefined || input.items !== undefined) {
    const basic = input.basic === undefined || input.basic === null ? values.basic : input.basic;
    const raw = input.items ?? values.items;
    const clean = payroll.cleanCalcInput({ basic: basic ?? 0, items: raw });
    values.basic = basic == null ? null : clean.basic;
    values.items = clean.items.map((it, i) => ({ pay_item_id: raw[i].pay_item_id ? Number(raw[i].pay_item_id) : null, ...it, name: it.name ?? (it.kind === "allowance" ? "Allowance" : "Deduction") }));
    values.edited = true;
  }
  await line.update(workOut(values, r));
  return line;
}

// The lines that stop a run going for review
async function checkReady(r) {
  const ls = await PayRunLine.findAll({ where: { pay_run_id: r.id, included: true }, include: [{ model: User, as: "user" }] });
  if (!ls.length) throw new Error("Nobody is being paid in this run");
  const missing = ls.filter((l) => !l.breakdown);
  if (missing.length) {
    const names = missing.map((l) => l.user.fullName());
    throw new Error(`Enter a basic salary for ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}, or leave them out of this run`);
  }
}

// Sends a draft for approval
async function submitRun(ctx, id, note) {
  ctx.need("payroll.manage", "run payroll");
  const r = await findRun(id);
  needDraft(r);
  await checkReady(r);
  const s = await settings();
  const second = s.second_approver_id ? await User.findByPk(s.second_approver_id) : null;
  await r.update({
    status: "review",
    submitted_by: ctx.user.id,
    submitted_at: new Date(),
    approved_by: null,
    approved_at: null,
    second_approved_by: null,
    second_approved_at: null,
    second_approver_id: second?.status === "active" ? second.id : null,
    history: [...r.history, event(ctx, "submitted", text(note, 500))],
  });
  notify(notifySubmitted, ctx, r);
  return r;
}

// Copies everyone's bank details and IDs as they are at approval
async function snapshotDetails(r, transaction) {
  const month = monthOf(r.period);
  const people = new Map((await payees(month)).map((p) => [p.user.id, p]));
  for (const l of await PayRunLine.findAll({ where: { pay_run_id: r.id }, transaction })) {
    const p = people.get(l.user_id) ?? (await payees(month, { userId: l.user_id }))[0];
    if (p) await l.update({ details: detailsSnapshot(p), issues: p.issues }, { transaction });
  }
}

/** HR's approval, or the second approver's */
async function approveRun(ctx, id, note) {
  const r = await findRun(id);
  if (r.status === "review") {
    ctx.need("payroll.manage", "approve pay runs");
    if (r.second_approver_id === ctx.user.id) throw new Error("You give the second approval, so someone else in HR approves it first");
    const next = r.second_approver_id ? "second_approval" : "approved";
    return sequelize.transaction(async (transaction) => {
      if (next === "approved") await snapshotDetails(r, transaction);
      await r.update({ status: next, approved_by: ctx.user.id, approved_at: new Date(), history: [...r.history, event(ctx, next === "approved" ? "approved" : "first_approved", text(note, 500))] }, { transaction });
      transaction.afterCommit(() => notify(next === "approved" ? notifyApproved : notifySecond, ctx, r));
      return r;
    });
  }
  if (r.status === "second_approval") {
    if (r.second_approver_id !== ctx.user.id) throw new Error("This pay run is waiting for its second approval");
    return sequelize.transaction(async (transaction) => {
      await snapshotDetails(r, transaction);
      await r.update({ status: "approved", second_approved_by: ctx.user.id, second_approved_at: new Date(), history: [...r.history, event(ctx, "approved", text(note, 500))] }, { transaction });
      transaction.afterCommit(() => notify(notifyApproved, ctx, r));
      return r;
    });
  }
  throw new Error(r.status === "approved" ? "This pay run is already approved" : "Send it for approval first");
}

// Back to draft, with the reason
async function sendBack(ctx, id, note) {
  const r = await findRun(id);
  if (r.status === "review") ctx.need("payroll.manage", "send pay runs back");
  else if (r.status === "second_approval") {
    if (r.second_approver_id !== ctx.user.id && !ctx.can("payroll.manage")) throw new Error("You don't have permission to send pay runs back");
  } else throw new Error(r.status === "approved" ? "This pay run is approved and locked" : "It's already a draft");
  const why = text(note, 500);
  if (!why) throw fail("note", "Say what needs changing");
  await r.update({ status: "draft", approved_by: null, approved_at: null, history: [...r.history, event(ctx, "sent_back", why)] });
  notify(notifySentBack, ctx, r, why);
  return r;
}

async function deleteRun(ctx, id) {
  ctx.need("payroll.manage", "run payroll");
  const r = await findRun(id);
  if (r.status !== "draft") throw new Error("Only a draft pay run can be deleted");
  await r.destroy();
  return true;
}

// What the person looking can do with a run
async function actionsFor(ctx, r) {
  const hr = ctx.can("payroll.manage");
  const out = [];
  if (r.status === "draft" && hr) out.push("edit", "submit", "delete");
  if (r.status === "review" && hr) {
    if (r.second_approver_id !== ctx.user.id) out.push("approve");
    out.push("send_back");
  }
  if (r.status === "second_approval") {
    if (r.second_approver_id === ctx.user.id) out.push("approve");
    if (r.second_approver_id === ctx.user.id || hr) out.push("send_back");
  }
  return out;
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

function notify(fn, ...args) {
  Promise.resolve()
    .then(() => fn(...args))
    .catch((e) => console.error(`Pay run email failed (${fn.name})`, e.message));
}

const email = () => require("./email");

async function hrPeople() {
  const users = await User.findAll({ where: { status: "active" } });
  const out = [];
  for (const u of users) if ((await u.permissions()).includes("payroll.manage")) out.push(u);
  return out;
}

async function send(ctx, to, r, headline, messageHtml) {
  const vars = {
    recipient: to.first_name,
    month: monthName(r.period),
    headline,
    message_html: messageHtml,
    button: { label: "Open the pay run", url: email().webUrl(`/payroll/runs/${r.id}`) },
  };
  await email().sendEmail(ctx.company, to.email, "payRun", vars);
}

const who = (ctx) => email().escapeHtml(ctx.user.fullName());
const quote = (note) => (note ? `<p><em>“${email().escapeHtml(note)}”</em></p>` : "");
const lastNote = (r) => r.history.at(-1)?.note ?? null;

async function notifySubmitted(ctx, r) {
  const t = (await totalsFor([r.id])).get(r.id);
  for (const to of await hrPeople()) {
    if (to.id === ctx.user.id || to.id === r.second_approver_id) continue;
    await send(ctx, to, r, "is ready for approval", `<p>${who(ctx)} has sent the pay run for approval: ${t.people} ${t.people === 1 ? "person" : "people"}, GH₵${t.net.toLocaleString("en-GH", { minimumFractionDigits: 2 })} net pay.</p>${quote(lastNote(r))}`);
  }
}

async function notifySecond(ctx, r) {
  const to = await User.findByPk(r.second_approver_id);
  if (to?.status !== "active") return;
  await send(ctx, to, r, "needs your approval", `<p>${who(ctx)} has approved the pay run. As the second approver, yours makes it final.</p>${quote(lastNote(r))}`);
}

async function notifyApproved(ctx, r) {
  // Everyone paid hears their payslip is ready
  await require("./payslips").notifyReady(ctx.company, r);
  for (const id of new Set([r.submitted_by, r.approved_by])) {
    if (!id || id === ctx.user.id) continue;
    const to = await User.findByPk(id);
    if (to?.status === "active") await send(ctx, to, r, "is approved", `<p>${who(ctx)} has approved the pay run. It's locked now.</p>${quote(lastNote(r))}`);
  }
}

async function notifySentBack(ctx, r, why) {
  const to = r.submitted_by && r.submitted_by !== ctx.user.id ? await User.findByPk(r.submitted_by) : null;
  if (to?.status !== "active") return;
  await send(ctx, to, r, "was sent back", `<p>${who(ctx)} has sent the pay run back to draft.</p>${quote(why)}`);
}

module.exports = {
  STATUSES,
  MONEY,
  settings,
  updateSettings,
  canSee,
  needSee,
  monthOf,
  payees,
  runs,
  run,
  lines,
  totalsFor,
  startRun,
  refreshRun,
  updateRun,
  saveLine,
  submitRun,
  approveRun,
  sendBack,
  deleteRun,
  actionsFor,
};

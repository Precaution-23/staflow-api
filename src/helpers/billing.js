// 👉 Keeping an invoice in step with the team.
//
// A company pays ahead, for 1 to 12 months, for the people it has then (at
// least 20). Every 3 months into an invoice's months we compare its active
// people (at least 20) with the people it has paid for, so only invoices of
// more than 3 months have checks. A change of at least 5 people counts,
// and for teams of 50 or more at least 10%, either way:
//   - grew: a top-up invoice for the extra people, for the months left
//   - shrank: a credit for the people gone, for the months left, taken off
//     the next invoice (never paid back)
// Nobody is surprised: 14 days before the check the company's owner gets
// an email with the numbers, and Settings › Plan shows them throughout. If
// the change appears later than that, the check waits until 14 days after
// the warning. If it's gone by then, nothing happens.
//
// Runs as the company (RLS), from the daily jobs and the plan screens.
const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const { INCLUDED_PEOPLE } = require("./plans");
const invoices = require("./invoices");
const { sendEmail, webUrl } = require("./email");

const { Invoice, BillingCheck, User, Company } = models;

const CHECK_EVERY_MONTHS = 3;
const NOTICE_DAYS = 14;
const MIN_PEOPLE = 5;
const MIN_PERCENT = 10;

const fmt = (m) => m.format("YYYY-MM-DD");
const ymd = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));

// At least 5 people, and at least 10% of those paid for (which only
// matters from 50 people up), either way
const counts = (covered, now) => {
  const d = Math.abs(now - covered);
  return d >= MIN_PEOPLE && d * 100 >= MIN_PERCENT * covered;
};

// The plan invoice running on this day
const planInvoice = (today) =>
  Invoice.findOne({
    where: { kind: "plan", status: { [Op.ne]: "void" }, period_start: { [Op.lte]: today }, period_end: { [Op.gte]: today } },
    order: [["period_start", "DESC"]],
  });

// Every 3 months into the invoice's months (3, 6 and 9 for a year)
const checkDates = (inv) => {
  const out = [];
  for (let k = CHECK_EVERY_MONTHS; k < (inv.months ?? 12); k += CHECK_EVERY_MONTHS) {
    const d = fmt(moment(ymd(inv.period_start)).add(k, "months"));
    if (d <= ymd(inv.period_end)) out.push(d);
  }
  return out;
};

const monthsLeft = (inv, from) => moment(ymd(inv.period_end)).add(1, "day").diff(moment(from), "months");

// People paid for now: the invoice's, moved by each top-up and credit since
function covered(inv, checks) {
  let n = inv.billed_people;
  for (const c of [...checks].sort((a, b) => (ymd(a.check_on) < ymd(b.check_on) ? -1 : 1))) {
    if (c.status === "topup") n += c.people;
    if (c.status === "credit") n -= c.people;
  }
  return n;
}

// What a check on checkOn would come to with this many active people
function assess(inv, checks, checkOn, active) {
  const paidFor = covered(inv, checks);
  const billedNow = Math.max(active, INCLUDED_PEOPLE);
  const months = monthsLeft(inv, checkOn);
  const people = Math.abs(billedNow - paidFor);
  const gross = people * inv.price * months;
  const amount = gross - Math.round((gross * inv.discount_percent) / 100);
  return {
    covered_people: paidFor,
    active_people: active,
    billed_now: billedNow,
    counts: counts(paidFor, billedNow),
    direction: billedNow > paidFor ? "grew" : billedNow < paidFor ? "shrank" : null,
    people,
    months,
    gross,
    amount,
  };
}

const activeCount = () => User.count({ where: { status: "active" } });

// 👉 Emails to the company's owner

async function tell(key, vars) {
  const owner = await invoices.owner();
  if (!owner?.email) return;
  const company = await Company.findByPk(owner.company_id);
  await sendEmail(company, owner.email, key, {
    from_name: "StaFlow",
    reply_to: (await require("./paymentDetails").contact()).email,
    first_name: owner.first_name,
    button: { label: "See the numbers", url: webUrl("/settings/plan") },
    rules_url: webUrl("/billing"),
    ...vars,
  }).catch((e) => console.error(`Email "${key}" failed`, e.message));
}

const peopleText = (n) => `${n} ${n === 1 ? "person" : "people"}`;

async function warn(inv, checkOn, a, today) {
  const actOn = fmt(moment.max(moment(checkOn), moment(today).add(NOTICE_DAYS, "days")));
  const check = await BillingCheck.create({
    invoice_id: inv.id,
    check_on: checkOn,
    act_on: actOn,
    direction: a.direction,
    covered_people: a.covered_people,
    active_people: a.active_people,
    people: a.people,
    months: a.months,
    amount: a.amount,
    warned_at: new Date(),
  });
  const grew = a.direction === "grew";
  await tell("billingNotice", {
    subject_line: grew ? "Your team has grown" : "Your team is smaller",
    paid_for: peopleText(a.covered_people),
    active: peopleText(a.active_people),
    change_html: grew
      ? `<p>If that's still so on <strong>${invoices.long(actOn)}</strong>, we'll send a top-up invoice for ${peopleText(a.people)} for the ${a.months} months left on your invoice: about <strong>${invoices.cedis(a.amount)}</strong>.</p><p>If some of them have left, turn their accounts off before then and they won't count.</p>`
      : `<p>If that's still so on <strong>${invoices.long(actOn)}</strong>, we'll credit ${peopleText(a.people)} for the ${a.months} months left on your invoice: about <strong>${invoices.cedis(a.amount)}</strong> off your next invoice.</p>`,
  });
  return check;
}

async function act(inv, check, a, today) {
  if (!a.counts || a.direction !== check.direction) {
    await check.update({ status: "cleared", done_at: new Date(), active_people: a.active_people });
    return check;
  }
  const settled = { people: a.people, months: a.months, amount: a.amount, active_people: a.active_people, covered_people: a.covered_people, done_at: new Date() };
  if (a.direction === "shrank") {
    await check.update({ ...settled, status: "credit" });
    await tell("billingCredit", {
      people: peopleText(a.people),
      amount: invoices.cedis(a.amount),
      months: a.months,
    });
    return check;
  }
  const owner = await invoices.owner();
  const company = await Company.findByPk(inv.company_id);
  const topup = await Invoice.create({
    kind: "topup",
    parent_id: inv.id,
    number: await invoices.newNumber(today),
    company_name: company.name,
    bill_to_name: owner ? `${owner.first_name} ${owner.last_name}`.trim() : inv.bill_to_name,
    bill_to_email: owner?.email ?? inv.bill_to_email,
    plan: inv.plan,
    price: inv.price,
    active_people: a.active_people,
    billed_people: a.people,
    months: a.months,
    free_months: 0,
    discount_percent: inv.discount_percent,
    subtotal: a.gross,
    free_amount: 0,
    discount_amount: a.gross - a.amount,
    amount: a.amount,
    period_start: ymd(check.check_on),
    period_end: ymd(inv.period_end),
    issued_on: today,
    due_on: fmt(moment(today).add(invoices.DAYS_TO_PAY, "days")),
    note: `Your team grew to ${peopleText(a.active_people)} at the check on ${invoices.long(ymd(check.check_on))}; ${inv.number} covered ${a.covered_people}.`,
    admin_name: "StaFlow (automatic)",
  });
  await check.update({ ...settled, status: "topup", topup_invoice_id: topup.id });
  if (topup.bill_to_email) await invoices.email(topup.id).catch((e) => console.error("Top-up invoice email failed", e.message));
  return check;
}

/**
 * The day's work for the signed-in company (tenancy set by the caller):
 * settle checks whose 14 days are up, and warn about the coming check.
 */
async function runDaily(today) {
  const inv = await planInvoice(today);
  if (!inv) return;
  const active = await activeCount();
  let checks = await BillingCheck.findAll({ where: { invoice_id: inv.id } });

  for (const c of checks.filter((x) => x.status === "warned" && ymd(x.act_on) <= today)) {
    const others = checks.filter((x) => x.id !== c.id);
    await act(inv, c, assess(inv, others, ymd(c.check_on), active), today);
    checks = await BillingCheck.findAll({ where: { invoice_id: inv.id } });
  }

  // The check whose 14-day window we're in
  const due = checkDates(inv).find((d) => fmt(moment(d).subtract(NOTICE_DAYS, "days")) <= today && today <= d);
  if (!due || checks.some((c) => ymd(c.check_on) === due)) return;
  const a = assess(inv, checks, due, active);
  if (a.counts) await warn(inv, due, a, today);
}

/**
 * Where the signed-in company stands, for Settings › Plan and the admin
 * portal: people paid for and active now, the next check and what it
 * would come to, a warning already sent, and credits waiting.
 */
async function standing(today = fmt(moment())) {
  const active = await activeCount();
  const pending = await BillingCheck.findAll({ where: { status: "credit", applied_invoice_id: null } });
  const base = {
    active_people: active,
    billed_now: Math.max(active, INCLUDED_PEOPLE),
    pending_credit: pending.reduce((n, c) => n + c.amount, 0),
    min_people: MIN_PEOPLE,
    min_percent: MIN_PERCENT,
    notice_days: NOTICE_DAYS,
  };
  const inv = await planInvoice(today);
  if (!inv) return { ...base, invoice_number: null, checks: [] };
  const checks = await BillingCheck.findAll({ where: { invoice_id: inv.id }, order: [["check_on", "DESC"]] });
  const warned = checks.find((c) => c.status === "warned") ?? null;
  const next = checkDates(inv).find((d) => d >= today && !checks.some((c) => ymd(c.check_on) === d && c.status !== "warned")) ?? null;
  const a = next ? assess(inv, checks.filter((c) => c !== warned), next, active) : null;
  return {
    ...base,
    invoice_number: inv.number,
    period_start: ymd(inv.period_start),
    period_end: ymd(inv.period_end),
    covered_people: covered(inv, checks),
    next_check_on: next,
    acts_on: warned ? ymd(warned.act_on) : next,
    warned: !!warned,
    projected: a && a.counts ? a.direction : null,
    projected_people: a?.counts ? a.people : 0,
    projected_months: a?.months ?? 0,
    projected_amount: a?.counts ? a.amount : 0,
    checks: checks.map((c) => ({ ...c.get({ plain: true }), check_on: ymd(c.check_on), act_on: ymd(c.act_on) })),
  };
}

module.exports = { runDaily, standing, assess, counts, checkDates, MIN_PEOPLE, MIN_PERCENT, NOTICE_DAYS };

// 👉 Whether a company can use StaFlow today
//
// A company pays for the months it chooses, 1 to 12 at a time, at the same
// prices whatever it chooses (src/helpers/invoices.js). It can use StaFlow
// on a day that:
//   - its free time covers (up to and including the date of trial_ends_at), or
//   - one of its plan invoices covers and that counts: paid, or nothing to
//     pay (every month free). An unpaid one counts up to its due date, so
//     the company has until then to pay.
// When none does, its subscription has ended. People can still sign in but
// see only the page that says so (src/context.js lets through the few
// fields that page needs); the owner and those who manage company settings
// see the invoices to pay there. Marking the invoice paid, a new invoice or
// more free time opens it again. Nothing is deleted.
//
// A suspended company is different: nobody can sign in at all.
//
// The daily jobs (runDaily below) email the owner 14 and 3 days before the
// last day and on the day after it, and tell the StaFlow team.
const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const { sendQuietly, companyUrl, adminUrl } = require("./email");
const paymentDetails = require("./paymentDetails");

const { Invoice, User } = models;

const ENDED = "Your company's StaFlow subscription has ended";
const REMIND_DAYS = [14, 3];

const ymd = (d) => (!d ? null : d instanceof Date ? moment(d).format("YYYY-MM-DD") : `${d}`.slice(0, 10));
const addDays = (d, n) => moment(d).add(n, "days").format("YYYY-MM-DD");
const today = () => moment().format("YYYY-MM-DD");
const teamEmail = () => process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";
const long = (d) => (d ? moment(d).format("D MMMM YYYY") : "");
const cedis = (n) => `GH₵${Number(n).toLocaleString("en-GB")}`;

const isPlan = (inv) => inv.kind === "plan" && inv.status !== "void";

// The stretches of days a company can use StaFlow, each with what gives it
function spans(company, invoices) {
  const out = [];
  if (company.trial_ends_at) out.push({ from: "0000-01-01", to: ymd(company.trial_ends_at), by: "trial" });
  for (const inv of invoices.filter(isPlan)) {
    const from = ymd(inv.period_start);
    if (inv.status === "paid" || Number(inv.amount) === 0) {
      out.push({ from, to: ymd(inv.period_end), by: "paid", invoice: inv });
      continue;
    }
    // Unpaid: up to its due date
    const to = [ymd(inv.period_end), ymd(inv.due_on)].sort()[0];
    if (to >= from) out.push({ from, to, by: "unpaid", invoice: inv });
  }
  return out;
}

/**
 * Where a company stands on a day, from its invoices (plan and top-up, any
 * status). active: it can use StaFlow. ends_on: the last day it can, if
 * nothing changes (spans that meet or overlap run on). ending: what runs
 * out then (trial, paid, unpaid). ended_on: when it's ended, its last day.
 */
function standing(company, invoices, on = today()) {
  const s = spans(company, invoices);
  const unpaid = invoices
    .filter((i) => isPlan(i) && i.status === "unpaid" && Number(i.amount) > 0)
    .sort((a, b) => (ymd(a.period_start) < ymd(b.period_start) ? -1 : 1))
    .map((i) => ({ id: i.id, number: i.number, amount: Number(i.amount), due_on: ymd(i.due_on), period_start: ymd(i.period_start), period_end: ymd(i.period_end) }));

  const now = s.filter((x) => x.from <= on && on <= x.to);
  if (!now.length) {
    const past = s.filter((x) => x.to < on).sort((a, b) => (a.to < b.to ? -1 : 1));
    return { active: false, ends_on: null, ending: null, days_left: 0, ended_on: past.at(-1)?.to ?? null, unpaid_invoices: unpaid };
  }
  let end = now.reduce((m, x) => (x.to > m.to ? x : m));
  for (let moved = true; moved; ) {
    moved = false;
    for (const x of s) {
      if (x.from <= addDays(end.to, 1) && x.to > end.to) {
        end = x;
        moved = true;
      }
    }
  }
  return {
    active: true,
    ends_on: end.to,
    ending: end.by,
    days_left: moment(end.to).diff(moment(on), "days"),
    ended_on: null,
    unpaid_invoices: unpaid,
  };
}

// The signed-in company's (row-level security keeps the invoices to it)
async function forCompany(company, on = today()) {
  const invoices = await Invoice.findAll({ where: { kind: "plan", status: { [Op.ne]: "void" } } });
  return standing(company, invoices.map((i) => i.get({ plain: true })), on);
}

// 👉 Emails

const owner = () => User.findOne({ where: { is_owner: true }, order: [["id", "ASC"]] });

async function tellOwner(company, key, vars) {
  const o = await owner();
  if (!o?.email) return;
  sendQuietly(company, o.email, key, {
    from_name: "StaFlow",
    reply_to: (await paymentDetails.contact()).email,
    first_name: o.first_name,
    button: { label: "See your plan and invoices", url: companyUrl(company, "/settings/plan") },
    ...vars,
  });
}

const tellTeam = (company, vars) =>
  sendQuietly(company, teamEmail(), "subscriptionTeam", {
    from_name: "StaFlow",
    button: { label: "Open in the admin portal", url: adminUrl(`/companies/${company.id}`) },
    ...vars,
  });

// What the owner should do, with how to pay
async function nextStep(s) {
  const inv = s.unpaid_invoices[0];
  if (inv) return `<p>Invoice <strong>${inv.number}</strong> for <strong>${cedis(inv.amount)}</strong> is waiting to be paid. Once it's paid, nothing changes for your team.</p>${await paymentDetails.howToPayHtml(inv.number)}`;
  return "<p>Reply to this email to tell us how many months you'd like your next invoice to cover (1 to 12). The price per person is the same whichever you choose.</p>";
}

/**
 * The day's reminders for the signed-in company (tenancy set by the
 * caller). Returns its standing, so the caller can skip the rest of the
 * day's work for a company whose subscription has ended.
 */
async function runDaily(company, on) {
  const s = await forCompany(company, on);
  if (s.active && REMIND_DAYS.includes(s.days_left)) {
    const trial = s.ending === "trial";
    await tellOwner(company, "subscriptionEnding", {
      subject_line: trial ? `Your StaFlow free trial ends on ${long(s.ends_on)}` : `Your StaFlow subscription ends on ${long(s.ends_on)}`,
      what: trial ? "free trial" : s.ending === "unpaid" ? "time to pay your invoice" : "subscription",
      ends_on: long(s.ends_on),
      days: s.days_left,
      next_html: await nextStep(s),
    });
    // The StaFlow team, once, if there's no invoice to carry on with
    if (s.days_left === REMIND_DAYS[0] && !s.unpaid_invoices.length)
      tellTeam(company, {
        headline: `${company.name}'s ${trial ? "free trial" : "subscription"} ends on ${long(s.ends_on)}`,
        detail_html: "<p>There's no invoice yet for the months after that. Make one in the admin portal, or the company's account will pause.</p>",
      });
  }
  if (!s.active && s.ended_on === addDays(on, -1)) {
    await tellOwner(company, "subscriptionEnded", { ended_on: long(s.ended_on), next_html: await nextStep(s) });
    tellTeam(company, {
      headline: `${company.name}'s subscription has ended`,
      detail_html: `<p>Its last day was ${long(s.ended_on)}. Its people now see a page saying the subscription has ended until an invoice is paid or a new one is made.</p>`,
    });
  }
  return s;
}

module.exports = { ENDED, REMIND_DAYS, standing, forCompany, runDaily };

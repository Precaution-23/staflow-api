const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const moment = require("moment");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { models } = require("../database/models");
const auth = require("../src/helpers/auth");
const tenancy = require("../src/utils/tenancy");
const subscription = require("../src/helpers/subscription");
const invoices = require("../src/helpers/invoices");
const billing = require("../src/helpers/billing");
const { companyHas } = require("../src/helpers/plans");

let api;
let acme;
let adminToken;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const asAdmin = (query, vars) => api.gql(query, vars, adminToken);
const asAcme = (fn) => tenancy.runAs({ companyId: acme.company.id }, fn);
const company = () => asAcme(() => models.Company.findByPk(acme.company.id));
const setTrialEnd = (d) => asAcme(async () => (await models.Company.findByPk(acme.company.id)).update({ trial_ends_at: d }));
const day = (n) => moment().add(n, "days").format("YYYY-MM-DD");
const SUB = "company { subscription { active ends_on ending days_left ended_on unpaid_invoices { number amount } } }";
const CREATE = `mutation ($c: ID!, $s: String!, $m: Int, $f: Int) { adminCreateInvoice(company_id: $c, period_start: $s, months: $m, free_months: $f) { id number months amount period_end due_on } }`;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
  await models.PlatformAdmin.create({ email: "team@staflow.test", name: "Kojo Admin", password_hash: await auth.hashPassword("Admin-Portal-Pass-9") });
  adminToken = ok(await api.gql(`mutation { adminSignIn(email: "team@staflow.test", password: "Admin-Portal-Pass-9") { token } }`)).adminSignIn.token;
  ok(await asAdmin(`mutation ($c: ID!) { adminSetPlan(company_id: $c, plan: "growth", free_until: "") { id } }`, { c: acme.company.id }));
});

after(async () => {
  await api.close();
});

test("an invoice covers 1 to 12 months at the same price a month", () => {
  const c = { plan: "growth", active_people: 25 };
  const three = invoices.terms(c, { periodStart: "2027-01-01", months: 3 });
  assert.equal(three.months, 3);
  assert.equal(three.period_end, "2027-03-31");
  assert.equal(three.amount, 25 * 30 * 3);
  const one = invoices.terms(c, { periodStart: "2027-01-15", months: 1 });
  assert.equal(one.period_end, "2027-02-14");
  assert.equal(one.amount, 25 * 30);
  assert.equal(invoices.terms(c, { periodStart: "2027-01-01" }).months, 12, "12 when left out");
  // A pilot's free months only count inside the invoice's months
  assert.equal(invoices.terms({ ...c, free_until: "2027-06-30" }, { periodStart: "2027-01-01", months: 3 }).free_months, 3);
  assert.throws(() => invoices.terms(c, { periodStart: "2027-01-01", months: 13 }), /1 to 12/);
  assert.throws(() => invoices.terms(c, { periodStart: "2027-01-01", months: 0 }), /1 to 12/);
  assert.throws(() => invoices.terms(c, { periodStart: "2027-01-01", months: 3, freeMonths: 4 }));
  // Headcount checks every 3 months, so only past 3 months
  assert.deepEqual(billing.checkDates({ period_start: "2027-01-01", period_end: "2027-03-31", months: 3 }), []);
  assert.deepEqual(billing.checkDates({ period_start: "2027-01-01", period_end: "2027-06-30", months: 6 }), ["2027-04-01"]);
});

test("free time, paid invoices and unpaid ones until they're due: where a company stands", () => {
  const trial = { trial_ends_at: new Date("2027-01-10T12:00:00") };
  const inv = (o) => ({ kind: "plan", status: "unpaid", amount: 900, id: 1, number: "SF-1", ...o });

  assert.deepEqual(
    [subscription.standing(trial, [], "2027-01-10").active, subscription.standing(trial, [], "2027-01-11").active],
    [true, false],
    "the free time's last day counts",
  );
  assert.equal(subscription.standing({}, [], "2027-01-01").active, false, "no free time and no invoice");

  // Paid: to the end of its months, joining on from the free time
  const paid = inv({ status: "paid", period_start: "2027-01-11", period_end: "2027-04-10", due_on: "2027-01-20" });
  const s = subscription.standing(trial, [paid], "2027-01-05");
  assert.equal(s.ends_on, "2027-04-10");
  assert.equal(s.ending, "paid");
  assert.equal(s.days_left, 95);

  // Unpaid: only until it's due
  const unpaid = inv({ period_start: "2027-01-11", period_end: "2027-04-10", due_on: "2027-01-25" });
  assert.equal(subscription.standing(trial, [unpaid], "2027-01-05").ends_on, "2027-01-25");
  assert.equal(subscription.standing(trial, [unpaid], "2027-01-05").ending, "unpaid");
  const gone = subscription.standing(trial, [unpaid], "2027-01-26");
  assert.equal(gone.active, false);
  assert.equal(gone.ended_on, "2027-01-25");
  assert.deepEqual(gone.unpaid_invoices.map((i) => i.number), ["SF-1"]);

  // Nothing to pay (every month free) counts as paid; void and top-ups don't count
  assert.equal(subscription.standing({}, [inv({ amount: 0, period_start: "2027-01-01", period_end: "2027-03-31", due_on: "2027-01-02" })], "2027-03-01").active, true);
  assert.equal(subscription.standing({}, [inv({ status: "void", period_start: "2027-01-01", period_end: "2027-03-31", due_on: "2027-03-01" })], "2027-02-01").active, false);
  assert.equal(subscription.standing({}, [inv({ kind: "topup", status: "paid", period_start: "2027-01-01", period_end: "2027-03-31", due_on: "2027-03-01" })], "2027-02-01").active, false);
  // A gap between invoices ends it at the first one's end
  const a = inv({ status: "paid", period_start: "2027-01-01", period_end: "2027-01-31", due_on: "2027-01-01" });
  const b = inv({ status: "paid", period_start: "2027-02-05", period_end: "2027-02-28", due_on: "2027-02-05" });
  assert.equal(subscription.standing({}, [a, b], "2027-01-15").ends_on, "2027-01-31");
  assert.equal(subscription.standing({}, [a, { ...b, period_start: "2027-02-01" }], "2027-01-15").ends_on, "2027-02-28");
});

test("once the subscription ends, people see only the page that says so; paying opens it again", async () => {
  const owner = acme.owner.access_token;
  const staff = acme.staff[0].access_token;
  assert.equal(ok(await api.gql(`{ ${SUB} }`, {}, owner)).company.subscription.active, true, "in its free trial");

  await setTrialEnd(new Date(Date.now() - 2 * 86400000));
  const sub = ok(await api.gql(`{ ${SUB} }`, {}, owner)).company.subscription;
  assert.equal(sub.active, false);
  assert.equal(sub.ended_on, day(-2));

  // The rest of StaFlow refuses, for everyone
  assert.equal(err(await api.gql(`{ departments { id } }`, {}, staff)), subscription.ENDED);
  assert.equal(err(await api.gql(`{ companyPlan { plan { key } } }`, {}, staff)), undefined, "the plan page's own fields work");
  assert.equal(err(await api.gql(`{ departments { id } }`, {}, owner)), subscription.ENDED);
  // Signing in still works, to reach that page
  const signIn = await api.gql(`mutation ($e: String!, $p: String!) { signIn(email: $e, password: $p) { company { subscription { active } } } }`, {
    e: acme.owner.user.email,
    p: "Correct-Horse-7",
  });
  assert.equal(ok(signIn).signIn.company.subscription.active, false);
  // Its careers page closes
  assert.equal(await companyHas(acme.company.id, "hiring"), false);

  // An invoice for 3 months from today: open until it's due
  const inv = ok(await asAdmin(CREATE, { c: acme.company.id, s: day(0), m: 3, f: 0 })).adminCreateInvoice;
  assert.equal(inv.months, 3);
  const open = ok(await api.gql(`{ ${SUB} }`, {}, owner)).company.subscription;
  assert.equal(open.active, true);
  assert.equal(open.ends_on, inv.due_on);
  assert.equal(open.ending, "unpaid");
  assert.deepEqual(open.unpaid_invoices.map((i) => i.number), [inv.number], "the owner sees what to pay");
  assert.deepEqual(ok(await api.gql(`{ ${SUB} }`, {}, staff)).company.subscription.unpaid_invoices, [], "staff don't");
  assert.equal(err(await api.gql(`{ departments { id } }`, {}, staff)), undefined);

  // Paid: to the end of its 3 months
  ok(await asAdmin(`mutation ($id: ID!) { adminMarkInvoicePaid(id: $id) { id } }`, { id: inv.id }));
  const paid = ok(await api.gql(`{ ${SUB} }`, {}, owner)).company.subscription;
  assert.equal(paid.ends_on, inv.period_end);
  assert.equal(paid.ending, "paid");

  // The admin portal shows it
  const listed = ok(await asAdmin(`{ adminCompanies { id subscription_active access_until access_ending } }`)).adminCompanies.find((c) => c.id === String(acme.company.id));
  assert.deepEqual({ ...listed, id: undefined }, { id: undefined, subscription_active: true, access_until: inv.period_end, access_ending: "paid" });

  // The next invoice starts the day after
  assert.equal(ok(await asAdmin(`query ($c: ID!) { adminInvoiceDraft(company_id: $c, months: 1) { period_start months } }`, { c: acme.company.id })).adminInvoiceDraft.period_start, moment(inv.period_end).add(1, "day").format("YYYY-MM-DD"));
});

test("the owner hears 14 and 3 days before the last day and the day after; the StaFlow team too", async () => {
  // A fresh start: void what the last test made, free time to 15 March
  await asAcme(() => models.Invoice.update({ status: "void" }, { where: {} }));
  await setTrialEnd(new Date("2027-03-15T12:00:00"));
  const c = await company();
  const { outbox } = require("../src/helpers/email");
  const team = process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";
  const sent = (to, key) => outbox.filter((m) => m.to === to && m.key === key).length;

  const before = sent(acme.owner.user.email, "subscriptionEnding");
  await asAcme(() => subscription.runDaily(c, "2027-02-28"));
  assert.equal(sent(acme.owner.user.email, "subscriptionEnding"), before, "nothing 15 days before");

  await asAcme(() => subscription.runDaily(c, "2027-03-01"));
  const mail = await waitForEmail(acme.owner.user.email, "subscriptionEnding");
  assert.match(mail.subject, /free trial ends on 15 March 2027/);
  const teamMail = await waitForEmail(team, "subscriptionTeam");
  assert.match(teamMail.subject, /free trial ends on 15 March 2027/);

  await asAcme(() => subscription.runDaily(c, "2027-03-12"));
  assert.equal(sent(acme.owner.user.email, "subscriptionEnding"), before + 2, "and 3 days before");

  const s = await asAcme(() => subscription.runDaily(c, "2027-03-16"));
  assert.equal(s.active, false);
  await waitForEmail(acme.owner.user.email, "subscriptionEnded");
  assert.match((await waitForEmail(team, "subscriptionTeam")).subject, /has ended/);
});

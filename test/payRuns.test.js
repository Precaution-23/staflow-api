const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { models, sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");
const tenancy = require("../src/utils/tenancy");
const { PAYE_2026, SSNIT_2026 } = require("../database/migrations/20261230100000-payroll");

let api;
let acme;
let other;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const asAcme = (fn) => tenancy.runAs({ companyId: acme.company.id }, fn);

const L = `id user { id first_name } included days_paid days_in_month monthly_basic basic gross taxable paye net worked_out edited issues items { pay_item_id name kind amount } details { name account_number }`;
const R = `id period pay_date status paye_from actions totals { people left_out not_worked_out gross net paye employee_ssnit } second_approver { id } history { action name note } lines { ${L} }`;
const start = (period, token = owner(), pay_date) => api.gql(`mutation ($p: String!, $d: String) { startPayrollRun(period: $p, pay_date: $d) { ${R} } }`, { p: period, d: pay_date }, token);
const get = (id, token = owner()) => api.gql(`query ($id: ID!) { payrollRun(id: $id) { ${R} } }`, { id }, token);
const saveLine = (id, input) => api.gql(`mutation ($id: ID!, $i: PayRunLineInput!) { savePayrollRunLine(id: $id, input: $i) { ${L} } }`, { id, i: input }, owner());
const act = (name, id, note, token = owner()) => api.gql(`mutation ($id: ID!, $n: String${name === "sendBackPayrollRun" ? "!" : ""}) { ${name}(id: $id, note: $n) { ${R} } }`, { id, n: note }, token);
const lineOf = (run, userId) => run.lines.find((l) => Number(l.user.id) === Number(userId));
const salary = (u, rate) =>
  api.gql(`mutation ($i: CompensationInput!) { recordCompensation(input: $i) { id } }`, { i: { user_id: u, pay_schedule: "salary", pay_type: "full_time", pay_per: "month", overtime_status: "exempt", pay_rate: rate, effective_date: "2026-01-01" } }, owner());

before(async () => {
  await resetDb();
  await models.TaxTable.bulkCreate([
    { kind: "paye", effective_from: "2026-09-01", data: PAYE_2026 },
    { kind: "ssnit", effective_from: "2026-09-01", data: SSNIT_2026 },
  ]);
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 4 });
  other = await companyWithStaff(api, { name: "Other", staff: 0 });

  // Kofi: 5,000 a month with a tax-free transport allowance. Efua: 6,000,
  // joined 16 November. Yaw: 3,000, left 10 November. Akosua: off payroll.
  ok(await salary(idOf(0), 5000));
  ok(await salary(idOf(1), 6000));
  ok(await salary(idOf(2), 3000));
  const transport = ok(await api.gql(`mutation { savePayItem(input: { name: "Transport", kind: "allowance", taxable: false, default_amount: 400 }) { id } }`, {}, owner())).savePayItem;
  for (const i of [0, 1]) ok(await api.gql(`mutation ($u: ID!, $p: ID!) { setPayrollPayItem(user_id: $u, pay_item_id: $p) { basic } }`, { u: idOf(i), p: transport.id }, owner()));
  ok(await api.gql(`mutation ($u: ID!) { savePayrollDetails(user_id: $u, input: { on_payroll: false }) { basic } }`, { u: idOf(3) }, owner()));
  await asAcme(async () => {
    const profile = await models.EmployeeProfile.forUser(idOf(1));
    await profile.set({ start_date: "2026-11-16" }).save();
    await models.Onboarding.create({ kind: "offboarding", user_id: idOf(2), start_date: "2026-11-10", status: "active" });
  });
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("a month's run: everyone on payroll, joiners and leavers prorated", async () => {
  assert.match(err(await start("2026-11", as(0))), /permission/);
  assert.match(err(await start("2027-05")), /next month at the earliest/);
  assert.match(err(await start("2026-11", owner(), "2027-03-01")), /month or the month after/);

  const run = ok(await start("2026-11")).startPayrollRun;
  assert.equal(run.status, "draft");
  assert.equal(run.pay_date, "2026-11-30");
  assert.equal(run.paye_from, "2026-09-01");
  assert.deepEqual(run.actions, ["edit", "submit", "delete"]);
  assert.equal(run.lines.length, 4, "the owner, Kofi, Efua and Yaw; Akosua is off payroll");

  const kofi = lineOf(run, idOf(0));
  assert.deepEqual([kofi.days_paid, kofi.basic, kofi.gross, kofi.taxable, kofi.paye, kofi.net], [30, 5000, 5400, 4725, 785.75, 4339.25]);

  const efua = lineOf(run, idOf(1));
  assert.deepEqual([efua.days_paid, efua.monthly_basic, efua.basic, efua.items[0].amount, efua.net], [15, 6000, 3000, 200, 2659.27]);

  const yaw = lineOf(run, idOf(2));
  assert.deepEqual([yaw.days_paid, yaw.basic, yaw.net], [10, 1000, 900.02]);

  // The owner has no salary: nothing is worked out yet
  const ama = lineOf(run, acme.owner.user.id);
  assert.equal(ama.worked_out, false);
  assert.equal(run.totals.not_worked_out, 1);
  assert.match(err(await act("submitPayrollRun", run.id)), /Enter a basic salary for Ama Owusu/);

  assert.match(err(await start("2026-11")), /already a pay run for November 2026/);
  assert.match(err(await get(run.id, as(0))), /permission/);
  assert.match(err(await get(run.id, other.owner.access_token)), /not found/);
});

test("HR changes pay for the month, refreshes, sends it and approves it; then it's locked", async () => {
  let run = ok(await api.gql(`query { payrollRuns { ${R} } }`, {}, owner())).payrollRuns.find((r) => r.period === "2026-11-01");
  const kofi = lineOf(run, idOf(0));

  // A one-off bonus for Kofi
  const items = [...kofi.items.map(({ pay_item_id, name, kind, amount }) => ({ pay_item_id, name, kind, amount, taxable: false })), { name: "Bonus", kind: "allowance", amount: 1000 }];
  const changed = ok(await saveLine(kofi.id, { items, note: "Q4 bonus" })).savePayrollRunLine;
  assert.deepEqual([changed.gross, changed.taxable, changed.paye, changed.net, changed.edited], [6400, 5725, 1035.75, 5089.25, true]);

  // Refreshing one person puts them back as their details say
  run = ok(await api.gql(`mutation ($id: ID!, $u: ID) { refreshPayrollRun(id: $id, user_id: $u) { ${R} } }`, { id: run.id, u: idOf(0) }, owner())).refreshPayrollRun;
  assert.equal(lineOf(run, idOf(0)).net, 4339.25);
  assert.equal(lineOf(run, idOf(0)).edited, false);

  // A basic for the owner this month, then Yaw left out
  const ama = lineOf(run, acme.owner.user.id);
  assert.equal(ok(await saveLine(ama.id, { basic: 5000 })).savePayrollRunLine.net, 3939.25);
  ok(await saveLine(lineOf(run, idOf(2)).id, { included: false }));
  assert.match(err(await saveLine(ama.id, { basic: -5 })), /basic salary/);

  run = ok(await act("submitPayrollRun", run.id, "November pay")).submitPayrollRun;
  assert.equal(run.status, "review");
  assert.deepEqual([run.totals.people, run.totals.left_out], [3, 1]);
  assert.equal(run.totals.net, 4339.25 + 2659.27 + 3939.25);
  assert.match(err(await saveLine(ama.id, { basic: 6000 })), /back to draft/);
  assert.deepEqual(run.actions, ["approve", "send_back"]);

  // Kofi's bank details, given while it's in review, are copied on approval
  ok(await api.gql(`mutation ($u: ID!) { savePayrollDetails(user_id: $u, input: { bank_name: "GCB", account_number: "1234567890" }) { basic } }`, { u: idOf(0) }, owner()));
  run = ok(await act("approvePayrollRun", run.id)).approvePayrollRun;
  assert.equal(run.status, "approved");
  assert.deepEqual(run.actions, []);
  assert.equal(lineOf(run, idOf(0)).details.account_number, "1234567890");
  assert.deepEqual(run.history.map((h) => h.action), ["started", "submitted", "approved"]);

  assert.match(err(await saveLine(ama.id, { basic: 6000 })), /approved and locked/);
  assert.match(err(await api.gql(`mutation ($id: ID!) { deletePayrollRun(id: $id) }`, { id: run.id }, owner())), /Only a draft/);
  assert.match(err(await act("sendBackPayrollRun", run.id, "Oops")), /approved and locked/);
});

test("a second approver: HR approves first, they give the final approval or send it back", async () => {
  // Akosua (off payroll, no payroll permission) gives the second approval
  const akosua = idOf(3);
  ok(await api.gql(`mutation ($u: ID) { updatePayrollSettings(second_approver_id: $u) { second_approver { id } } }`, { u: akosua }, owner()));
  assert.match(err(await api.gql(`mutation { updatePayrollSettings(second_approver_id: null) { second_approver { id } } }`, {}, as(3))), /permission/);

  let run = ok(await start("2026-12")).startPayrollRun;
  assert.equal(lineOf(run, idOf(2)), undefined, "Yaw left in November");
  assert.equal(lineOf(run, idOf(1)).basic, 6000, "Efua's first full month");
  ok(await saveLine(lineOf(run, acme.owner.user.id).id, { included: false }));
  run = ok(await act("submitPayrollRun", run.id)).submitPayrollRun;
  assert.equal(run.second_approver.id, `${akosua}`);

  // Akosua sees it but can't approve before HR does
  assert.deepEqual(ok(await get(run.id, as(3))).payrollRun.actions, []);
  assert.match(err(await act("approvePayrollRun", run.id, null, as(3))), /permission/);
  assert.equal(ok(await api.gql(`query { payrollRuns { id } }`, {}, as(3))).payrollRuns.length, 2);
  assert.match(err(await api.gql(`query { payrollRuns { id } }`, {}, as(1))), /permission/);

  run = ok(await act("approvePayrollRun", run.id)).approvePayrollRun;
  assert.equal(run.status, "second_approval");
  const mail = await waitForEmail(acme.staff[3].user.email, "payRun");
  assert.match(mail.subject, /December 2026 pay run needs your approval/);

  // Akosua sends it back with a reason; the owner hears
  assert.match(err(await act("sendBackPayrollRun", run.id, " ", as(3))), /what needs changing/);
  run = ok(await act("sendBackPayrollRun", run.id, "Check Efua's transport", as(3))).sendBackPayrollRun;
  assert.equal(run.status, "draft");
  assert.match((await waitForEmail(acme.owner.user.email, "payRun")).subject, /was sent back/);

  run = ok(await act("submitPayrollRun", run.id)).submitPayrollRun;
  run = ok(await act("approvePayrollRun", run.id)).approvePayrollRun;
  assert.match(err(await act("approvePayrollRun", run.id)), /second approval/);
  run = ok(await act("approvePayrollRun", run.id, "Fine", as(3))).approvePayrollRun;
  assert.equal(run.status, "approved");
  assert.deepEqual(run.history.map((h) => h.action), ["started", "submitted", "first_approved", "sent_back", "submitted", "first_approved", "approved"]);
  assert.equal(run.history.at(-1).name, "Akosua Owusu");

  // The second approver can't also give HR's approval
  ok(await api.gql(`mutation ($u: ID) { updatePayrollSettings(second_approver_id: $u) { second_approver { id } } }`, { u: acme.owner.user.id }, owner()));
  const jan = ok(await start("2027-01")).startPayrollRun;
  ok(await saveLine(lineOf(jan, acme.owner.user.id).id, { included: false }));
  ok(await act("submitPayrollRun", jan.id));
  assert.match(err(await act("approvePayrollRun", jan.id)), /someone else in HR approves it first/);
  ok(await api.gql(`mutation ($id: ID!) { sendBackPayrollRun(id: $id, note: "Not yet") { id } }`, { id: jan.id }, owner()));
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { deletePayrollRun(id: $id) }`, { id: jan.id }, owner())).deletePayrollRun, true);

  // Another company sees none of it
  assert.equal(ok(await api.gql(`query { payrollRuns { id } }`, {}, other.owner.access_token)).payrollRuns.length, 0);
});

test("payslips: everyone paid sees their own and hears it's ready; HR downloads the lists for the bank, SSNIT and GRA", async () => {
  const runs = ok(await api.gql(`query { payrollRuns { id period } }`, {}, owner())).payrollRuns;
  const nov = runs.find((r) => r.period === "2026-11-01");

  // Kofi was paid in November and December
  assert.match((await waitForEmail(acme.staff[0].user.email, "payslipReady")).subject, /Your payslip for (November|December) 2026 is ready/);
  const S = `id period pay_date net gross days_paid breakdown { paye net lines { name } } details { name account_number }`;
  const mine = ok(await api.gql(`query { myPayslips { ${S} } }`, {}, as(0))).myPayslips;
  assert.deepEqual(mine.map((p) => p.period), ["2026-12-01", "2026-11-01"]);
  assert.equal(mine[1].net, 4339.25);
  const pdf = ok(await api.gql(`query ($id: ID!) { payslipPdf(id: $id) { filename content } }`, { id: mine[1].id }, as(0))).payslipPdf;
  assert.equal(pdf.filename, "Payslip November 2026 - Kofi Mensah.pdf");
  assert.equal(Buffer.from(pdf.content, "base64").subarray(0, 5).toString(), "%PDF-");

  // Others can't see it; Yaw, left out in November, has none
  assert.match(err(await api.gql(`query ($id: ID!) { payslip(id: $id) { id } }`, { id: mine[1].id }, as(1))), /not found/);
  assert.equal(ok(await api.gql(`query ($id: ID!) { payslip(id: $id) { id } }`, { id: mine[1].id }, owner())).payslip.id, mine[1].id);
  assert.equal(ok(await api.gql(`query { myPayslips { id } }`, {}, as(2))).myPayslips.length, 0);

  // The lists
  const list = (id, kind, token = owner()) => api.gql(`query ($id: ID!, $k: String!) { payrollRunSchedule(id: $id, kind: $k) { title filename header rows missing } }`, { id, k: kind }, token);
  assert.match(err(await list(nov.id, "bank", as(0))), /permission/);
  const bank = ok(await list(nov.id, "bank")).payrollRunSchedule;
  assert.equal(bank.filename, "Bank transfers November 2026.csv");
  assert.deepEqual(bank.rows.map((r) => r[0]), ["Ama Owusu", "Efua Asante", "Kofi Mensah", "Total"]);
  assert.deepEqual(bank.rows[2].slice(5), ["1234567890", "4339.25", "Salary Nov 2026"]);
  assert.equal(bank.rows.at(-1)[6], (3939.25 + 2659.27 + 4339.25).toFixed(2));
  assert.equal(bank.missing, 2, "Ama and Efua have no bank account");

  const ssnit = ok(await list(nov.id, "ssnit")).payrollRunSchedule;
  assert.equal(ssnit.header[5], "Employee 5.5%");
  assert.deepEqual(ssnit.rows.find((r) => r[0] === "Kofi Mensah").slice(4), ["5000.00", "275.00", "650.00", "925.00", "675.00", "250.00"]);

  // The SSNIT and Tier 2 files, laid out like their Excel templates
  const xl = (id, kind) =>
    api.gql(`query ($id: ID!, $k: String!) { payrollRunSchedule(id: $id, kind: $k) { filename sheet header rows money_columns missing } }`, { id, k: kind }, owner());
  const tier1 = ok(await xl(nov.id, "tier1")).payrollRunSchedule;
  assert.equal(tier1.filename, "SSNIT Tier 1 November 2026.xlsx");
  assert.equal(tier1.sheet, "Worksheet");
  assert.deepEqual(tier1.header, ["SS Number", "Surname", "First Name", "Submitted Salary", "Tier 1 Contribution (13.5%)"]);
  assert.deepEqual(tier1.rows.find((r) => r[2] === "Kofi").slice(1), ["Mensah", "Kofi", "5000.00", "675.00"]);
  assert.equal(tier1.rows.length, ssnit.rows.length - 1, "everyone on the SSNIT list, no total row");
  assert.deepEqual(tier1.money_columns, [3, 4]);
  const tier2 = ok(await xl(nov.id, "tier2")).payrollRunSchedule;
  assert.equal(tier2.filename, "Tier 2 November 2026.xlsx");
  assert.equal(tier2.sheet, "Member Contribution Data Sheet");
  assert.deepEqual(tier2.header, ["#", "Ghana Card No.", "Last Name", "First Name", "Other Names", "Basic Salary", "Tier 2 Contribution (5%)"]);
  assert.deepEqual(tier2.rows.map((r) => r[0]), tier2.rows.map((_, i) => `${i + 1}`));
  assert.deepEqual(tier2.rows.find((r) => r[3] === "Kofi").slice(2), ["Mensah", "Kofi", "", "5000.00", "250.00"]);
  assert.equal(ok(await list(nov.id, "bank")).payrollRunSchedule.filename.endsWith(".csv"), true);

  const paye = ok(await list(nov.id, "paye")).payrollRunSchedule;
  assert.equal(paye.rows.at(-1).at(-1), "1947.23");
  assert.equal(paye.rows.find((r) => r[0] === "Kofi Mensah")[1], "", "no TIN or Ghana Card on the run");
  assert.match(err(await list(nov.id, "payslips")), /Choose one of/);

  const all = ok(await api.gql(`query ($id: ID!) { payrollRunPayslipsPdf(id: $id) { filename content } }`, { id: nov.id }, owner())).payrollRunPayslipsPdf;
  assert.equal(all.filename, "Payslips November 2026.pdf");

  // Not before it's approved
  const jan = ok(await start("2027-01")).startPayrollRun;
  assert.match(err(await list(jan.id, "bank")), /once the pay run is approved/);
  assert.match(err(await api.gql(`query ($id: ID!) { payslip(id: $id) { id } }`, { id: jan.lines[0].id }, owner())), /not found/);
});

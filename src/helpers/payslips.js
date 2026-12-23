// 👉 Payroll basics (Ghana), step 3: payslips and the schedules.
//
// When a pay run is approved, everyone paid in it gets a payslip: they see
// it under My payslips, download it as a PDF and get an email saying it's
// ready (a link, never the payslip itself). HR (payroll.manage) and the
// run's second approver can download anyone's, or all of a run's in one PDF.
//
// From an approved run HR also downloads, as CSV:
//   bank          net pay per bank account, to upload to the bank
//   mobile_money  net pay per mobile money number
//   cash          who's paid in cash
//   ssnit         contributions per person, with Tier 1 and Tier 2
//   tier1, tier2  the files for SSNIT and the Tier 2 trustee, as Excel sheets
//                 laid out like their upload templates
//   paye          the monthly PAYE figures GRA asks for
// The figures and bank details are those copied into the run when it was
// approved.
const fs = require("fs");
const moment = require("moment");
const { PDFDocument, rgb } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const { models } = require("../../database/models");
const payRuns = require("./payRuns");

const { PayRun, PayRunLine, User } = models;

const SCHEDULES = ["bank", "mobile_money", "cash", "ssnit", "tier1", "tier2", "paye"];

const money = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const ymd = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));
const monthName = (period) => moment(ymd(period), "YYYY-MM-DD").format("MMMM YYYY");
const long = (d) => moment(ymd(d), "YYYY-MM-DD").format("D MMMM YYYY");
const amount = (n) => money(n).toFixed(2);
// 6,500.00 on the payslip
const shown = (n) => Number(money(n)).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cedis = (n) => `GH₵${Number(money(n)).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------------------
// Who sees what
// ---------------------------------------------------------------------------

// Payslips are in approved runs only
async function findLine(id) {
  const line = id ? await PayRunLine.findByPk(id, { include: [{ model: PayRun, as: "run" }, { model: User, as: "user" }] }) : null;
  if (!line || !line.included || line.run.status !== "approved") throw new Error("Payslip not found");
  return line;
}

// Your own, or anyone's for HR and the run's second approver
async function checkLine(ctx, line) {
  if (line.user_id === ctx.user.id) return;
  if (await payRuns.canSee(ctx, line.run)) return;
  throw new Error("Payslip not found");
}

async function payslip(ctx, id) {
  const line = await findLine(id);
  await checkLine(ctx, line);
  return line;
}

// Your payslips, newest first
async function mine(ctx) {
  const lines = await PayRunLine.findAll({
    where: { user_id: ctx.user.id, included: true },
    include: [{ model: PayRun, as: "run", where: { status: "approved" } }, { model: User, as: "user" }],
  });
  return lines.sort((a, b) => ymd(b.run.period).localeCompare(ymd(a.run.period)));
}

async function approvedRun(ctx, id) {
  const run = await payRuns.run(ctx, id);
  if (run.status !== "approved") throw new Error("Payslips and schedules are ready once the pay run is approved");
  return run;
}

// ---------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------

let fonts = null;
const fontBytes = () =>
  (fonts ??= {
    regular: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
    bold: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")),
  });

const INK = rgb(0.18, 0.18, 0.22);
const MUTED = rgb(0.45, 0.45, 0.5);
const LINE = rgb(0.86, 0.86, 0.9);
const SOFT = rgb(0.965, 0.965, 0.975);

// The company's colour, e.g. "#c2410c"
function brandOf(company) {
  const m = /^#?([0-9a-f]{6})$/i.exec(company.brand_color ?? "");
  if (!m) return rgb(0x5b / 255, 0x4b / 255, 0xd6 / 255);
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// The last four digits only
const masked = (v) => (v ? `•••• ${`${v}`.replace(/\s+/g, "").slice(-4)}` : null);

function paidBy(d) {
  if (d.payment_method === "mobile_money") return [`Mobile money${d.momo_network ? ` (${d.momo_network})` : ""}`, masked(d.momo_number)].filter(Boolean).join(" ");
  if (d.payment_method === "cash") return "Cash";
  return [d.bank_name || "Bank transfer", masked(d.account_number)].filter(Boolean).join(" ");
}

// Draws one payslip on a new page
function drawPayslip(doc, f, company, line) {
  const run = line.run;
  const d = line.details ?? {};
  const b = line.breakdown;
  const brand = brandOf(company);
  const page = doc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();
  const M = 50;
  let y = height - M;
  const text = (s, x, yy, { size = 10, font = f.regular, color = INK } = {}) => page.drawText(`${s ?? ""}`, { x, y: yy, size, font, color });
  const right = (s, xr, yy, opts = {}) => text(s, xr - (opts.font ?? f.regular).widthOfTextAtSize(`${s ?? ""}`, opts.size ?? 10), yy, opts);
  const rule = (yy, x1 = M, x2 = width - M) => page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: 0.8, color: LINE });

  // Heading
  page.drawRectangle({ x: 0, y: height - 8, width, height: 8, color: brand });
  text(company.name, M, y - 16, { size: 18, font: f.bold, color: brand });
  right("PAYSLIP", width - M, y - 16, { size: 18, font: f.bold });
  right(monthName(run.period), width - M, y - 32, { size: 10, color: MUTED });
  y -= 66;

  // Who and how they're paid
  const half = (width - 2 * M) / 2;
  const fact = (label, value, x, yy) => {
    text(label, x, yy, { size: 8, color: MUTED });
    text(value || "—", x + 92, yy, { size: 9 });
  };
  text(d.name || line.user.fullName(), M, y, { size: 13, font: f.bold });
  if (d.job_title) text(d.job_title, M, y - 15, { size: 9, color: MUTED });
  y -= 36;
  const left = [
    ["Employee number", d.employee_number],
    ["Ghana Card", d.national_id_number],
    ["SSNIT number", d.social_security_number],
    ["TIN", d.tax_id],
  ];
  const rightFacts = [
    ["Pay date", long(run.pay_date)],
    ["Period", `1–${moment(ymd(run.period)).daysInMonth()} ${moment(ymd(run.period)).format("MMMM YYYY")}`],
    ["Days paid", `${line.days_paid} of ${line.days_in_month}`],
    ["Paid by", paidBy(d)],
  ];
  for (let i = 0; i < 4; i++) {
    fact(left[i][0], left[i][1], M, y - i * 15);
    fact(rightFacts[i][0], rightFacts[i][1], M + half, y - i * 15);
  }
  y -= 4 * 15 + 18;

  // Earnings and deductions, side by side
  const colW = half - 10;
  const lx = M;
  const rx = M + half + 10;
  const head = (label, x) => {
    page.drawRectangle({ x, y: y - 6, width: colW, height: 20, color: SOFT });
    text(label, x + 8, y, { size: 8, font: f.bold, color: MUTED });
    right("GH₵", x + colW - 8, y, { size: 8, font: f.bold, color: MUTED });
  };
  head("EARNINGS", lx);
  head("DEDUCTIONS", rx);
  y -= 26;
  const earnings = [[line.days_paid < line.days_in_month ? `Basic salary (${line.days_paid} of ${line.days_in_month} days)` : "Basic salary", b.basic]];
  for (const l of b.lines.filter((x) => x.kind === "allowance")) earnings.push([`${l.name}${l.taxable ? "" : " (tax-free)"}`, l.amount]);
  const deductions = [];
  if (b.employee_ssnit) deductions.push(["SSNIT (employee)", b.employee_ssnit]);
  deductions.push(["Income tax (PAYE)", b.paye]);
  for (const l of b.lines.filter((x) => x.kind === "deduction")) deductions.push([l.name, l.amount]);
  const rows = Math.max(earnings.length, deductions.length);
  for (let i = 0; i < rows; i++) {
    if (earnings[i]) {
      text(earnings[i][0], lx + 8, y, { size: 9 });
      right(shown(earnings[i][1]), lx + colW - 8, y, { size: 9 });
    }
    if (deductions[i]) {
      text(deductions[i][0], rx + 8, y, { size: 9 });
      right(shown(deductions[i][1]), rx + colW - 8, y, { size: 9 });
    }
    y -= 16;
  }
  rule(y + 8, lx, lx + colW);
  rule(y + 8, rx, rx + colW);
  y -= 6;
  const totalDeductions = money(b.employee_ssnit + b.paye + b.deductions);
  text("Gross pay", lx + 8, y, { size: 9, font: f.bold });
  right(shown(b.gross), lx + colW - 8, y, { size: 9, font: f.bold });
  text("Total deductions", rx + 8, y, { size: 9, font: f.bold });
  right(shown(totalDeductions), rx + colW - 8, y, { size: 9, font: f.bold });
  y -= 46;

  // Net pay
  page.drawRectangle({ x: M, y: y - 16, width: width - 2 * M, height: 44, color: brand });
  text("NET PAY", M + 14, y + 6, { size: 9, font: f.bold, color: rgb(1, 1, 1) });
  text(paidBy(d), M + 14, y - 7, { size: 8, color: rgb(1, 1, 1) });
  right(cedis(b.net), width - M - 14, y, { size: 18, font: f.bold, color: rgb(1, 1, 1) });
  y -= 52;

  // How the tax was worked out
  text("How PAYE was worked out", M, y, { size: 10, font: f.bold });
  y -= 16;
  const how = [
    ["Gross pay", b.gross],
    ...(b.non_taxable_allowances ? [["Less tax-free allowances", -b.non_taxable_allowances]] : []),
    ...(b.employee_ssnit ? [["Less SSNIT (employee)", -b.employee_ssnit]] : []),
    ...(b.tax_relief ? [["Less deductions before tax", -b.tax_relief]] : []),
    ["Taxable pay", b.taxable],
    ["PAYE", b.paye],
  ];
  for (const [label, n] of how) {
    const strong = label === "Taxable pay" || label === "PAYE";
    text(label, M, y, { size: 9, font: strong ? f.bold : f.regular });
    right(n < 0 ? `−${shown(-n)}` : shown(n), M + half - 10, y, { size: 9, font: strong ? f.bold : f.regular });
    y -= 14;
  }
  y -= 12;

  // What the employer pays on top
  text("Paid by your employer, on top of your pay", M, y, { size: 10, font: f.bold });
  y -= 16;
  const employer = [["SSNIT (employer)", b.employer_ssnit]];
  if (b.ssnit_base) {
    employer.push(
      ["SSNIT in all, yours and your employer's", b.employee_ssnit + b.employer_ssnit],
      ["   Tier 1, to SSNIT", b.tier1],
      ["   Tier 2, to your pension trustee", b.tier2],
    );
  }
  for (const [label, n] of employer) {
    text(label, M, y, { size: 9 });
    right(shown(n), M + half - 10, y, { size: 9 });
    y -= 14;
  }

  // Footer
  rule(M + 30);
  text(`PAYE bands from ${long(b.paye_from)}; SSNIT rates from ${long(b.ssnit_from)}. Amounts in Ghana cedis.`, M, M + 16, { size: 7.5, color: MUTED });
  text(`Made with StaFlow for ${company.name}. Questions about your pay? Ask HR.`, M, M + 5, { size: 7.5, color: MUTED });
}

async function newDoc(title) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = {
    regular: await doc.embedFont(fontBytes().regular, { subset: true }),
    bold: await doc.embedFont(fontBytes().bold, { subset: true }),
  };
  doc.setTitle(title);
  doc.setAuthor("StaFlow");
  return { doc, f };
}

const fileName = (line) => `Payslip ${monthName(line.run.period)} - ${(line.details?.name || line.user.fullName()).replace(/[\\/:*?"<>|]+/g, "")}.pdf`;

async function pdf(company, line) {
  const { doc, f } = await newDoc(`Payslip, ${monthName(line.run.period)}`);
  drawPayslip(doc, f, company, line);
  return Buffer.from(await doc.save());
}

// Everyone's payslips in a run, one a page
async function runPdf(ctx, runId) {
  const run = await approvedRun(ctx, runId);
  const lines = (await payRuns.lines(run.id)).filter((l) => l.included);
  const { doc, f } = await newDoc(`Payslips, ${monthName(run.period)}`);
  for (const l of lines) {
    l.run = run;
    drawPayslip(doc, f, ctx.company, l);
  }
  return { filename: `Payslips ${monthName(run.period)}.pdf`, content: Buffer.from(await doc.save()).toString("base64") };
}

async function linePdf(ctx, id) {
  const line = await payslip(ctx, id);
  return { filename: fileName(line), content: (await pdf(ctx.company, line)).toString("base64") };
}

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

/**
 * One of a run's schedules: { title, filename, header, rows, missing }.
 * missing: how many rows lack a detail the bank, SSNIT or GRA needs.
 * The Excel ones (tier1, tier2) also give sheet and money_columns, and
 * have no total row, as the upload templates don't.
 */
async function schedule(ctx, runId, kind) {
  if (!SCHEDULES.includes(kind)) throw new Error(`Choose one of: ${SCHEDULES.join(", ")}`);
  if (!ctx.can("payroll.manage")) throw new Error("You don't have permission to download payroll schedules");
  const run = await approvedRun(ctx, runId);
  const month = monthName(run.period);
  const lines = (await payRuns.lines(run.id)).filter((l) => l.included);
  const name = (l) => l.details?.name || l.user.fullName();
  const num = (l) => l.details?.employee_number ?? "";
  const reference = `Salary ${moment(ymd(run.period)).format("MMM YYYY")}`;
  const sum = (ls, f) => amount(ls.reduce((s, l) => s + Number(f(l)), 0));
  let missing = 0;
  const need = (...vals) => {
    if (vals.some((v) => !v)) missing += 1;
  };

  if (kind === "bank") {
    const ls = lines.filter((l) => (l.details?.payment_method ?? "bank") === "bank");
    const rows = ls.map((l) => {
      const d = l.details ?? {};
      need(d.bank_name, d.account_number);
      return [name(l), num(l), d.bank_name ?? "", d.bank_branch ?? "", d.account_name || name(l), d.account_number ?? "", amount(l.net), reference];
    });
    if (rows.length) rows.push(["Total", "", "", "", "", "", sum(ls, (l) => l.net), ""]);
    return { title: "Bank transfers", filename: `Bank transfers ${month}.csv`, header: ["Name", "Employee number", "Bank", "Branch", "Account name", "Account number", "Amount (GHS)", "Reference"], rows, missing };
  }
  if (kind === "mobile_money") {
    const ls = lines.filter((l) => l.details?.payment_method === "mobile_money");
    const rows = ls.map((l) => {
      need(l.details.momo_number);
      return [name(l), num(l), l.details.momo_network ?? "", l.details.momo_number ?? "", amount(l.net), reference];
    });
    if (rows.length) rows.push(["Total", "", "", "", sum(ls, (l) => l.net), ""]);
    return { title: "Mobile money", filename: `Mobile money ${month}.csv`, header: ["Name", "Employee number", "Network", "Number", "Amount (GHS)", "Reference"], rows, missing };
  }
  if (kind === "cash") {
    const ls = lines.filter((l) => l.details?.payment_method === "cash");
    const rows = ls.map((l) => [name(l), num(l), amount(l.net), ""]);
    if (rows.length) rows.push(["Total", "", sum(ls, (l) => l.net), ""]);
    return { title: "Cash", filename: `Cash ${month}.csv`, header: ["Name", "Employee number", "Amount (GHS)", "Signature"], rows, missing };
  }
  if (kind === "ssnit") {
    const r = run.ssnit_table.data;
    const ls = lines.filter((l) => l.breakdown?.ssnit_base > 0);
    const rows = ls.map((l) => {
      const d = l.details ?? {};
      const b = l.breakdown;
      need(d.social_security_number, d.national_id_number);
      return [name(l), num(l), d.social_security_number ?? "", d.national_id_number ?? "", amount(b.ssnit_base), amount(b.employee_ssnit), amount(b.employer_ssnit), amount(b.employee_ssnit + b.employer_ssnit), amount(b.tier1), amount(b.tier2)];
    });
    const t = (f) => sum(ls, (l) => f(l.breakdown));
    if (rows.length) rows.push(["Total", "", "", "", t((b) => b.ssnit_base), t((b) => b.employee_ssnit), t((b) => b.employer_ssnit), t((b) => b.employee_ssnit + b.employer_ssnit), t((b) => b.tier1), t((b) => b.tier2)]);
    return {
      title: "SSNIT contributions",
      filename: `SSNIT ${month}.csv`,
      header: [
        "Name",
        "Employee number",
        "SSNIT number",
        "Ghana Card number",
        "Basic salary (GHS)",
        `Employee ${r.employee_rate}%`,
        `Employer ${r.employer_rate}%`,
        "Total",
        `Tier 1 (${r.tier1_rate}%) to SSNIT`,
        `Tier 2 (${r.tier2_rate}%) to trustee`,
      ],
      rows,
      missing,
    };
  }
  if (kind === "tier1" || kind === "tier2") {
    const ls = lines.filter((l) => l.breakdown?.ssnit_base > 0);
    // Names as they were at approval; runs approved before these were kept
    // fall back to the person's names now
    const first = (l) => l.details?.first_name ?? l.user.first_name ?? "";
    const last = (l) => l.details?.last_name ?? l.user.last_name ?? "";
    if (kind === "tier1") {
      const rows = ls.map((l) => {
        need(l.details?.social_security_number);
        return [l.details?.social_security_number ?? "", last(l), first(l), amount(l.breakdown.ssnit_base), amount(l.breakdown.tier1)];
      });
      // Option Code, the template's first column, is left out for now
      const header = ["SS Number", "Surname", "First Name", "Submitted Salary", `Tier 1 Contribution (${run.ssnit_table.data.tier1_rate}%)`];
      return { title: "SSNIT Tier 1", filename: `SSNIT Tier 1 ${month}.xlsx`, sheet: "Worksheet", header, rows, money_columns: [3, 4], missing };
    }
    const rate = run.ssnit_table.data.tier2_rate;
    const rows = ls.map((l, i) => {
      need(l.details?.national_id_number);
      // Basic Salary is what the 5% is worked out on: basic pay up to the SSNIT ceiling
      return [`${i + 1}`, l.details?.national_id_number ?? "", last(l), first(l), "", amount(l.breakdown.ssnit_base), amount(l.breakdown.tier2)];
    });
    return {
      title: "Tier 2",
      filename: `Tier 2 ${month}.xlsx`,
      sheet: "Member Contribution Data Sheet",
      header: ["#", "Ghana Card No.", "Last Name", "First Name", "Other Names", "Basic Salary", `Tier 2 Contribution (${rate}%)`],
      rows,
      money_columns: [5, 6],
      missing,
    };
  }
  // paye
  const rows = lines.map((l) => {
    const d = l.details ?? {};
    const b = l.breakdown;
    const tin = d.tax_id || d.national_id_number;
    need(tin);
    return [name(l), tin ?? "", d.job_title ?? "", amount(b.basic), amount(b.allowances - b.non_taxable_allowances), amount(b.non_taxable_allowances), amount(b.gross), amount(b.employee_ssnit), amount(b.tax_relief), amount(b.taxable), amount(b.paye)];
  });
  const t = (f) => sum(lines, (l) => f(l.breakdown));
  if (rows.length) rows.push(["Total", "", "", t((b) => b.basic), t((b) => b.allowances - b.non_taxable_allowances), t((b) => b.non_taxable_allowances), t((b) => b.gross), t((b) => b.employee_ssnit), t((b) => b.tax_relief), t((b) => b.taxable), t((b) => b.paye)]);
  return {
    title: "PAYE for GRA",
    filename: `PAYE ${month}.csv`,
    header: ["Name", "TIN or Ghana Card", "Position", "Basic salary", "Taxed allowances", "Tax-free allowances", "Gross pay", "SSNIT (employee)", "Deductions before tax", "Taxable pay", "PAYE"],
    rows,
    missing,
  };
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

// Tells everyone paid in an approved run that their payslip is ready
async function notifyReady(company, run) {
  const email = require("./email");
  const lines = (await payRuns.lines(run.id)).filter((l) => l.included);
  // (no amounts: it shows on locked screens)
  await require("./push").push(lines.map((l) => l.user.id), "payslips", {
    title: "Payslip ready",
    body: `Your payslip for ${monthName(run.period)} is ready`,
    url: "/payslips",
  });
  for (const l of lines) {
    if (l.user.status !== "active") continue;
    await email
      .sendEmail(company, l.user.email, "payslipReady", {
        recipient: l.user.first_name,
        month: monthName(run.period),
        pay_date: long(run.pay_date),
        button: { label: "See your payslip", url: email.webUrl(`/payslips?open=${l.id}`) },
      })
      .catch((e) => console.error("Payslip email failed", e.message));
  }
}

module.exports = { SCHEDULES, mine, payslip, linePdf, runPdf, schedule, notifyReady };

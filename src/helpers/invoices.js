// 👉 Invoices for StaFlow plans, in GHS, for the months the company
// chooses: 1 to 12 at a time, at the same prices whatever it chooses.
//
// An invoice is the plan's monthly cost (at least 20 people) × its months,
// less any free months (a pilot's free_until) and the volume discount for
// larger teams. The company can use StaFlow while an invoice covers the day
// (src/helpers/subscription.js). The StaFlow team makes them in the admin portal, emails
// them as a PDF and marks them paid; the company sees them in Settings ›
// Plan. As with plans (src/helpers/admin.js), lists across companies come
// from a SECURITY DEFINER function and every change runs as the company.
const fs = require("fs");
const moment = require("moment");
const { PDFDocument, rgb } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const { planOf, monthlyCost, discountPercent, INCLUDED_PEOPLE } = require("./plans");
const { sendEmail, webUrl, escapeHtml } = require("./email");

const { Invoice, Company, User, BillingCheck } = models;

const MAX_MONTHS = 12;
const DAYS_TO_PAY = 14;
const fail = (field, message) => new RequestError([{ field, message }]);
const ymd = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : `${d}`.slice(0, 10));
const today = () => moment().format("YYYY-MM-DD");
const asCompany = (companyId, fn) => tenancy.runAs({ ...tenancy.current(), companyId: Number(companyId) }, fn);

const paymentDetails = require("./paymentDetails");

// GH₵1,530
const cedis = (n) => `GH₵${Number(n).toLocaleString("en-GB")}`;
const long = (d) => (d ? moment(d).format("D MMMM YYYY") : "");

// An invoice as the API gives it out (a model or a row from the function)
function plain(row) {
  const r = row?.get ? row.get({ plain: true }) : row;
  if (!r) return null;
  const out = { ...r };
  for (const k of ["period_start", "period_end", "issued_on", "due_on", "paid_on"]) out[k] = ymd(r[k]);
  out.sent_at = r.sent_at ? new Date(r.sent_at).toISOString() : null;
  out.created_at = new Date(r.createdAt ?? r.created_at).toISOString();
  out.overdue = out.status === "unpaid" && out.due_on < today();
  return out;
}

/**
 * What `months` months from periodStart cost the company now. freeMonths
 * left out counts the months that start on or before the company's
 * free_until.
 */
function terms(company, { periodStart, months = MAX_MONTHS, freeMonths, credit = 0 } = {}) {
  const start = moment(periodStart, "YYYY-MM-DD", true);
  if (!start.isValid()) throw fail("period_start", "Use a date like 2027-01-01");
  const count = Number(months);
  if (!Number.isInteger(count) || count < 1 || count > MAX_MONTHS) throw fail("months", `Choose from 1 to ${MAX_MONTHS} months`);
  const end = start.clone().add(count, "months").subtract(1, "day");
  const freeUntil = ymd(company.free_until);
  let free = freeMonths;
  if (free === undefined || free === null) {
    free = 0;
    if (freeUntil) for (let i = 0; i < count; i++) if (start.clone().add(i, "months").format("YYYY-MM-DD") <= freeUntil) free++;
  }
  free = Number(free);
  if (!Number.isInteger(free) || free < 0 || free > count) throw fail("free_months", `Give a number of free months from 0 to ${count}, the months it covers`);

  const plan = planOf(company.plan);
  const active = Number(company.active_people);
  const { billed_people: billed, amount: monthly } = monthlyCost(plan, active);
  const subtotal = monthly * count;
  const freeAmount = monthly * free;
  const pct = discountPercent(active);
  const discount = Math.round(((subtotal - freeAmount) * pct) / 100);
  // Leavers' credits from the last invoice, never more than the invoice
  const credited = Math.min(Number(credit) || 0, subtotal - freeAmount - discount);
  return {
    plan: plan.key,
    plan_name: plan.name,
    price: plan.price,
    active_people: active,
    billed_people: billed,
    months: count,
    free_months: free,
    discount_percent: pct,
    subtotal,
    free_amount: freeAmount,
    discount_amount: discount,
    credit_amount: credited,
    amount: subtotal - freeAmount - discount - credited,
    period_start: start.format("YYYY-MM-DD"),
    period_end: end.format("YYYY-MM-DD"),
  };
}

// All invoices, or one company's, newest first (for the portal)
const list = async ({ companyId = null, invoiceId = null } = {}) =>
  (
    await sequelize.query("SELECT * FROM staflow_invoices(:company, :invoice)", {
      replacements: { company: companyId ? Number(companyId) : null, invoice: invoiceId ? Number(invoiceId) : null },
      type: sequelize.QueryTypes.SELECT,
    })
  ).map(plain);

async function find(id) {
  const [row] = await list({ invoiceId: id });
  if (!row) throw new Error("Invoice not found");
  return row;
}

// Where the next invoice starts: after the last one, else when the trial
// ends, else today
async function nextStart(company) {
  const last = (await list({ companyId: company.id }))
    .filter((i) => i.kind === "plan" && i.status !== "void")
    .sort((a, b) => (a.period_end < b.period_end ? 1 : -1))[0];
  if (last) return moment(last.period_end).add(1, "day").format("YYYY-MM-DD");
  const trialEnd = company.status === "trial" && company.trial_ends_at ? moment(company.trial_ends_at).format("YYYY-MM-DD") : null;
  return trialEnd && trialEnd > today() ? trialEnd : today();
}

// The invoice a company would get (for the portal's "New invoice" form)
async function draft(company, periodStart, months, freeMonths) {
  return terms(company, { periodStart: periodStart || (await nextStart(company)), months: months ?? MAX_MONTHS, freeMonths, credit: await pendingCredit(company.id) });
}

// Leavers' credits (src/helpers/billing.js) not yet taken off an invoice
async function pendingCredit(companyId) {
  const rows = await asCompany(companyId, () => BillingCheck.findAll({ where: { status: "credit", applied_invoice_id: null } }));
  return rows.reduce((n, r) => n + r.amount, 0);
}

// Invoice numbers run across companies: SF-2027-0001
async function newNumber(issued) {
  const [{ n }] = await sequelize.query("SELECT nextval('invoice_numbers') AS n", { type: sequelize.QueryTypes.SELECT });
  return `SF-${issued.slice(0, 4)}-${String(n).padStart(4, "0")}`;
}

const owner = () => User.findOne({ where: { is_owner: true }, order: [["id", "ASC"]] });

async function create(admin, company, { period_start: periodStart, months, free_months: freeMonths, note, send, to }) {
  const t = terms(company, { periodStart, months: months ?? MAX_MONTHS, freeMonths, credit: await pendingCredit(company.id) });
  const clash = (await list({ companyId: company.id })).find(
    (i) => i.kind === "plan" && i.status !== "void" && i.period_start <= t.period_end && i.period_end >= t.period_start,
  );
  if (clash) throw fail("period_start", `${clash.number} already covers part of those months. Void it first, or start after ${long(clash.period_end)}.`);

  const invoice = await asCompany(company.id, async () => {
    const o = await owner();
    const issued = today();
    const created = await Invoice.create({
      ...t,
      kind: "plan",
      number: await newNumber(issued),
      company_name: company.name,
      bill_to_name: o ? `${o.first_name} ${o.last_name}`.trim() : null,
      bill_to_email: o?.email ?? null,
      issued_on: issued,
      due_on: moment(issued).add(DAYS_TO_PAY, "days").format("YYYY-MM-DD"),
      note: note?.trim() || null,
      admin_id: admin.id,
      admin_name: admin.name,
    });
    // The credits it took off are used up
    if (t.credit_amount) await BillingCheck.update({ applied_invoice_id: created.id }, { where: { status: "credit", applied_invoice_id: null } });
    return created;
  });
  if (send) return email(invoice.id, to);
  return find(invoice.id);
}

// 👉 The PDF

let fonts = null;
const fontBytes = () =>
  (fonts ??= {
    regular: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
    bold: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")),
  });

const BRAND = rgb(0x5b / 255, 0x4b / 255, 0xd6 / 255);
const INK = rgb(0.18, 0.18, 0.22);
const MUTED = rgb(0.45, 0.45, 0.5);
const LINE = rgb(0.86, 0.86, 0.9);

async function pdf(inv) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fontBytes().regular, { subset: true });
  const bold = await doc.embedFont(fontBytes().bold, { subset: true });
  doc.setTitle(`StaFlow invoice ${inv.number}`);
  doc.setAuthor("StaFlow");

  const page = doc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();
  const M = 50;
  let y = height - M;
  const text = (s, x, yy, { size = 10, font = regular, color = INK } = {}) => page.drawText(`${s}`, { x, y: yy, size, font, color });
  const right = (s, xr, yy, opts = {}) => text(s, xr - (opts.font ?? regular).widthOfTextAtSize(`${s}`, opts.size ?? 10), yy, opts);
  const rule = (yy) => page.drawLine({ start: { x: M, y: yy }, end: { x: width - M, y: yy }, thickness: 0.8, color: LINE });
  const pay = await paymentDetails.full();
  const t = { email: pay.contact_email, phone: pay.contact_phone };

  // Heading
  text("StaFlow", M, y - 18, { size: 24, font: bold, color: BRAND });
  right("INVOICE", width - M, y - 18, { size: 20, font: bold });
  right(inv.number, width - M, y - 34, { size: 10, color: MUTED });
  y -= 70;

  // From / bill to / dates
  const col2 = M + 190;
  const col3 = width - M - 150;
  text("FROM", M, y, { size: 8, font: bold, color: MUTED });
  text("BILL TO", col2, y, { size: 8, font: bold, color: MUTED });
  text("DATES", col3, y, { size: 8, font: bold, color: MUTED });
  y -= 15;
  const from = ["StaFlow", t.email, t.phone].filter(Boolean);
  const to = [inv.company_name, inv.bill_to_name, inv.bill_to_email].filter(Boolean);
  const dates = [`Issued ${long(inv.issued_on)}`, `Due ${long(inv.due_on)}`];
  for (let i = 0; i < 3; i++) {
    if (from[i]) text(from[i], M, y - i * 14, { font: i ? regular : bold });
    if (to[i]) text(to[i], col2, y - i * 14, { font: i ? regular : bold });
    if (dates[i]) text(dates[i], col3, y - i * 14);
  }
  y -= 70;

  // Lines
  rule(y + 14);
  text("DESCRIPTION", M, y, { size: 8, font: bold, color: MUTED });
  right("AMOUNT", width - M, y, { size: 8, font: bold, color: MUTED });
  y -= 10;
  rule(y);
  y -= 22;
  const plan = planOf(inv.plan);
  const line = (title, sub, amount) => {
    text(title, M, y, { font: bold });
    right(amount, width - M, y);
    if (sub) text(sub, M, y - 14, { size: 9, color: MUTED });
    y -= sub ? 38 : 26;
  };
  const monthly = inv.billed_people * inv.price;
  if (inv.kind === "topup")
    line(
      `Top-up: ${inv.billed_people} more ${inv.billed_people === 1 ? "person" : "people"} on ${plan.name}, ${long(inv.period_start)} to ${long(inv.period_end)}`,
      `${inv.billed_people} × ${cedis(inv.price)} a person a month × ${inv.months} ${inv.months === 1 ? "month" : "months"} left on your invoice`,
      cedis(inv.subtotal),
    );
  else
    line(
      `${plan.name} plan, ${long(inv.period_start)} to ${long(inv.period_end)}`,
      `${inv.billed_people} people × ${cedis(inv.price)} a person a month × ${inv.months} ${inv.months === 1 ? "month" : "months"}` +
        (inv.billed_people > inv.active_people ? ` (every plan covers at least ${INCLUDED_PEOPLE} people)` : ""),
      cedis(inv.subtotal),
    );
  if (inv.free_months)
    line(`${inv.free_months === 1 ? "1 month" : `${inv.free_months} months`} free`, `${inv.free_months} × ${cedis(monthly)}`, `−${cedis(inv.free_amount)}`);
  if (inv.discount_amount)
    line(`Volume discount (${inv.discount_percent}%)`, `For teams of ${inv.discount_percent === 20 ? "251" : "101"} people or more`, `−${cedis(inv.discount_amount)}`);
  if (inv.credit_amount) line("Credit for leavers", "From the checks on your last invoice: people you'd paid for who left", `−${cedis(inv.credit_amount)}`);
  rule(y + 12);
  y -= 8;
  text("Total due", M, y, { size: 13, font: bold });
  right(cedis(inv.amount), width - M, y, { size: 13, font: bold });
  y -= 16;
  text("Amounts in Ghana cedis (GHS).", M, y, { size: 8, color: MUTED });
  y -= 12;
  const basis =
    inv.kind === "topup"
      ? `${inv.active_people} active people on ${long(inv.period_start)}, ${inv.billed_people} more than your invoice covered.`
      : `Billed for ${inv.billed_people} people: ${inv.active_people} active on ${long(inv.issued_on)}${inv.billed_people > inv.active_people ? `, at least ${INCLUDED_PEOPLE}` : ""}.`;
  text(basis, M, y, { size: 8, color: MUTED });
  y -= 11;
  if (inv.kind === "topup" || inv.months > 3) {
    text("We check every 3 months: a change of 5 people or more (10% from 50 people) brings a top-up invoice, or a credit off your next one.", M, y, { size: 8, color: MUTED });
    y -= 11;
    text(`You'll hear 14 days before. The details: ${webUrl("/billing")}`, M, y, { size: 8, color: MUTED });
    y -= 11;
  }
  if (inv.kind === "plan") {
    text(`Your team can use StaFlow until ${long(inv.period_end)} once this is paid. Unpaid, until it's due.`, M, y, { size: 8, color: MUTED });
    y -= 11;
  }
  y -= 19;

  // Paid / void
  if (inv.status !== "unpaid") {
    const paid = inv.status === "paid";
    const color = paid ? rgb(0.13, 0.6, 0.33) : rgb(0.8, 0.2, 0.2);
    page.drawRectangle({ x: M, y: y - 34, width: width - 2 * M, height: 46, borderColor: color, borderWidth: 1.2, color: rgb(1, 1, 1) });
    text(paid ? "PAID" : "VOID", M + 14, y - 12, { size: 14, font: bold, color });
    const detail = paid
      ? `On ${long(inv.paid_on)}${inv.payment_reference ? ` · reference ${inv.payment_reference}` : ""}`
      : inv.void_reason || "This invoice was cancelled and needn't be paid.";
    text(detail, M + 14, y - 27, { size: 9, color: MUTED });
    y -= 64;
  }

  // How to pay: bank and Mobile Money side by side (helpers/paymentDetails.js)
  if (inv.status === "unpaid") {
    text("How to pay", M, y, { size: 11, font: bold });
    y -= 18;
    if (!pay.sections.length) {
      text(`Email ${t.email} for our bank and Mobile Money details.`, M, y);
      y -= 14;
    } else {
      const colWidth = (width - 2 * M) / pay.sections.length;
      let lowest = y;
      pay.sections.forEach((s, i) => {
        const x = M + i * colWidth;
        let yy = y;
        text(s.title.toUpperCase(), x, yy, { size: 8, font: bold, color: MUTED });
        yy -= 14;
        for (const l of s.lines) {
          if (l.label) {
            text(l.label, x, yy, { size: 9, color: MUTED });
            // Long values (an account name) shrink to fit their column
            let size = 10;
            while (size > 7 && bold.widthOfTextAtSize(l.value, size) > colWidth - 100) size -= 0.5;
            text(l.value, x + 92, yy, { font: bold, size });
          } else text(l.value, x, yy);
          yy -= 14;
        }
        lowest = Math.min(lowest, yy);
      });
      y = lowest;
    }
    if (pay.note) {
      text(pay.note, M, y - 2, { size: 9, color: MUTED });
      y -= 14;
    }
    text(`Please use ${inv.number} as the payment reference.`, M, y - 2, { size: 10, font: bold });
    y -= 34;
  }

  if (inv.note) {
    text("Note", M, y, { size: 11, font: bold });
    y -= 16;
    // Wrap at the page width
    const words = inv.note.split(/\s+/);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (regular.widthOfTextAtSize(next, 10) > width - 2 * M) {
        text(cur, M, y);
        y -= 14;
        cur = w;
      } else cur = next;
    }
    if (cur) text(cur, M, y);
  }

  // Footer
  rule(M + 26);
  text(`Questions about this invoice? ${t.email}${t.phone ? ` · ${t.phone}` : ""}`, M, M + 10, { size: 8, color: MUTED });

  return Buffer.from(await doc.save());
}

// 👉 Sending and settling

async function email(id, to) {
  const inv = await find(id);
  if (inv.status === "void") throw new Error("That invoice was voided");
  const address = `${to ?? ""}`.trim() || inv.bill_to_email;
  if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw fail("to", "Give an email address to send it to");
  const file = await pdf(inv);
  await asCompany(inv.company_id, async () => {
    const company = await Company.findByPk(inv.company_id);
    await sendEmail(company, address, "invoice", {
      from_name: "StaFlow",
      reply_to: (await paymentDetails.contact()).email,
      pay_html: inv.status === "unpaid" ? await paymentDetails.howToPayHtml(inv.number) : "",
      number: inv.number,
      amount: cedis(inv.amount),
      plan_name: planOf(inv.plan).name,
      period: `${long(inv.period_start)} to ${long(inv.period_end)}`,
      due: long(inv.due_on),
      note_html: inv.note ? `<p><em>${escapeHtml(inv.note)}</em></p>` : "",
      button: { label: "See your invoices", url: webUrl("/settings/plan") },
      attachments: [{ filename: `StaFlow invoice ${inv.number}.pdf`, content: file, contentType: "application/pdf" }],
    });
    await Invoice.update({ sent_to: address, sent_at: new Date() }, { where: { id: inv.id } });
  });
  return find(id);
}

async function markPaid(id, { paid_on: paidOn, reference }) {
  const inv = await find(id);
  if (inv.status === "void") throw new Error("That invoice was voided");
  const on = paidOn || today();
  if (!moment(on, "YYYY-MM-DD", true).isValid()) throw fail("paid_on", "Use a date like 2027-01-15");
  if (on > today()) throw fail("paid_on", "That's in the future");
  await asCompany(inv.company_id, () =>
    Invoice.update({ status: "paid", paid_on: on, payment_reference: reference?.trim() || null }, { where: { id: inv.id } }),
  );
  return find(id);
}

// Paid by mistake: back to unpaid
async function markUnpaid(id) {
  const inv = await find(id);
  if (inv.status !== "paid") throw new Error("That invoice isn't marked paid");
  await asCompany(inv.company_id, () => Invoice.update({ status: "unpaid", paid_on: null, payment_reference: null }, { where: { id: inv.id } }));
  return find(id);
}

async function voidInvoice(id, reason) {
  const inv = await find(id);
  if (inv.status === "paid") throw new Error("That invoice is paid. Mark it unpaid first if it was a mistake");
  await asCompany(inv.company_id, async () => {
    await Invoice.update({ status: "void", void_reason: reason?.trim() || null }, { where: { id: inv.id } });
    // Credits it took off go back for the next one
    await BillingCheck.update({ applied_invoice_id: null }, { where: { applied_invoice_id: inv.id } });
  });
  return find(id);
}

// The signed-in company's own invoices (RLS keeps them to its own)
const ours = async () => (await Invoice.findAll({ order: [["period_start", "DESC"], ["id", "DESC"]] })).map(plain);
const oursOne = async (id) => plain(await Invoice.findByPk(id));

module.exports = {
  terms,
  draft,
  create,
  list,
  find,
  email,
  markPaid,
  markUnpaid,
  voidInvoice,
  pdf,
  ours,
  oursOne,
  cedis,
  long,
  owner,
  newNumber,
  pendingCredit,
  DAYS_TO_PAY,
  MAX_MONTHS,
};

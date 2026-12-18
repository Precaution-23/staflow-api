// 👉 How companies pay StaFlow: bank transfer and Mobile Money details, and
// who to contact about a bill.
//
// The StaFlow team keeps them in the admin portal's Payment details page
// (one row, id 1, no company). Invoices (PDF and email), Settings › Plan,
// the "subscription ended" page and billing emails show them, with the
// invoice number as the payment reference.
//
// Until they're filled in, invoices fall back to STAFLOW_PAYMENT_DETAILS
// in .env, and then to "email us for our details". The billing contact
// falls back to STAFLOW_TEAM_EMAIL and STAFLOW_TEAM_PHONE.
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");

const { PaymentDetails } = models;

const MOMO_NETWORKS = ["MTN MoMo", "Telecel Cash", "AT Money"];
const FIELDS = [
  "bank_name",
  "bank_account_name",
  "bank_account_number",
  "bank_branch",
  "bank_swift",
  "momo_network",
  "momo_number",
  "momo_name",
  "billing_email",
  "billing_phone",
  "note",
];
const LIMITS = { bank_swift: 20, momo_number: 20, billing_phone: 30, bank_account_number: 40, note: 500, billing_email: 254, bank_account_name: 160, momo_name: 160 };

const clean = (v) => {
  const s = `${v ?? ""}`.trim().replace(/\s+/g, " ");
  return s || null;
};

// The saved details, every field (null when not given)
async function get() {
  const row = await PaymentDetails.findByPk(1);
  const out = Object.fromEntries(FIELDS.map((f) => [f, row?.[f] ?? null]));
  return {
    ...out,
    updated_by_name: row?.updated_by_name ?? null,
    updated_at: row ? row.updatedAt.toISOString() : null,
    has_bank: !!out.bank_account_number,
    has_momo: !!out.momo_number,
  };
}

// Who to contact about a bill
async function contact(details) {
  const d = details ?? (await get());
  return {
    email: d.billing_email || process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app",
    phone: d.billing_phone || process.env.STAFLOW_TEAM_PHONE || "",
  };
}

/**
 * How to pay, as sections of label and value lines, for the PDF and the
 * pages. Empty when nothing is set (the caller says to email instead).
 */
async function howToPay(details) {
  const d = details ?? (await get());
  const sections = [];
  if (d.has_bank)
    sections.push({
      title: "Bank transfer",
      lines: [
        ["Bank", [d.bank_name, d.bank_branch].filter(Boolean).join(", ")],
        ["Account name", d.bank_account_name],
        ["Account number", d.bank_account_number],
        ["SWIFT code", d.bank_swift],
      ]
        .filter(([, v]) => v)
        .map(([label, value]) => ({ label, value })),
    });
  if (d.has_momo)
    sections.push({
      title: "Mobile Money",
      lines: [
        ["Network", d.momo_network],
        ["Number", d.momo_number],
        ["Name", d.momo_name],
      ]
        .filter(([, v]) => v)
        .map(([label, value]) => ({ label, value })),
    });
  // Before the page was filled in: the old .env text, a line each
  if (!sections.length) {
    const legacy = (process.env.STAFLOW_PAYMENT_DETAILS || "").replace(/\\n/g, "\n").trim();
    if (legacy) sections.push({ title: "How to pay", lines: legacy.split("\n").map((value) => ({ label: null, value })) });
  }
  return { sections, note: d.note || null };
}

// How to pay, for an email
async function howToPayHtml(reference) {
  const { escapeHtml } = require("./email");
  const { sections, note } = await howToPay();
  if (!sections.length) return `<p>Email ${escapeHtml((await contact()).email)} for our bank and Mobile Money details.</p>`;
  const block = sections
    .map(
      (s) =>
        `<p style="margin:0 0 12px;"><strong>${escapeHtml(s.title)}</strong><br />` +
        s.lines.map((l) => (l.label ? `${escapeHtml(l.label)}: <strong>${escapeHtml(l.value)}</strong>` : escapeHtml(l.value))).join("<br />") +
        "</p>",
    )
    .join("");
  const ref = reference ? `<p style="margin:0 0 12px;">Please use <strong>${escapeHtml(reference)}</strong> as the payment reference.</p>` : "";
  return block + ref + (note ? `<p style="margin:0 0 12px;"><em>${escapeHtml(note)}</em></p>` : "");
}

const fail = (errors) => new RequestError(errors);

function check(v) {
  const errors = [];
  const need = (f, message) => !v[f] && errors.push({ field: f, message });
  for (const [f, n] of Object.entries(LIMITS)) if (v[f] && v[f].length > n) errors.push({ field: f, message: `Keep it to ${n} characters` });

  const bank = ["bank_name", "bank_account_name", "bank_account_number", "bank_branch", "bank_swift"].some((f) => v[f]);
  if (bank) {
    need("bank_name", "Give the bank's name");
    need("bank_account_name", "Give the name on the account");
    need("bank_account_number", "Give the account number");
    if (v.bank_account_number && !/^[0-9][0-9 -]{5,30}[0-9]$/.test(v.bank_account_number)) errors.push({ field: "bank_account_number", message: "Use digits only (spaces and dashes are fine)" });
    if (v.bank_swift && !/^[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?$/.test(v.bank_swift)) errors.push({ field: "bank_swift", message: "A SWIFT code has 8 or 11 letters and digits" });
  }
  const momo = ["momo_network", "momo_number", "momo_name"].some((f) => v[f]);
  if (momo) {
    need("momo_network", "Choose the network");
    need("momo_number", "Give the Mobile Money number");
    need("momo_name", "Give the name the number is registered in");
    if (v.momo_network && !MOMO_NETWORKS.includes(v.momo_network)) errors.push({ field: "momo_network", message: "Choose the network" });
    if (v.momo_number && !/^(\+233|0)\d{9}$/.test(v.momo_number.replace(/[\s-]/g, ""))) errors.push({ field: "momo_number", message: "Use a Ghana number like 024 123 4567" });
  }
  if (!bank && !momo) errors.push({ field: "bank_name", message: "Give bank details, Mobile Money details or both" });
  if (v.billing_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.billing_email)) errors.push({ field: "billing_email", message: "Give a valid email address" });
  if (errors.length) throw fail(errors);
}

// Saves the details (the whole form), as the signed-in admin
async function save(admin, input) {
  const v = Object.fromEntries(FIELDS.map((f) => [f, clean(input[f])]));
  if (v.bank_swift) v.bank_swift = v.bank_swift.toUpperCase();
  if (v.billing_email) v.billing_email = v.billing_email.toLowerCase();
  check(v);
  await PaymentDetails.upsert({ id: 1, ...v, updated_by_name: admin.name });
  return full();
}

// Everything the pages show: the details, the contact and how to pay
async function full() {
  const d = await get();
  const c = await contact(d);
  const { sections } = await howToPay(d);
  return { ...d, contact_email: c.email, contact_phone: c.phone || null, sections };
}

module.exports = { get, full, save, contact, howToPay, howToPayHtml, MOMO_NETWORKS, FIELDS };

const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const nodemailer = require("nodemailer");
const { models } = require("../../database/models");
const storage = require("../utils/storage");

// Sends StaFlow emails in the company's colours, with its logo and footer.
// Templates are in src/templates/emails.yml.
//
// In tests nothing is sent: messages collect in `outbox`.

const outbox = [];

let transporter;
const transport = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "localhost",
      port: Number(process.env.SMTP_PORT || 1025),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
    });
  }
  return transporter;
};

let templates;
const loadTemplates = () => {
  if (!templates || process.env.NODE_ENV === "development") {
    templates = yaml.load(fs.readFileSync(path.join(__dirname, "../templates/emails.yml"), "utf-8"));
  }
  return templates;
};

const escapeHtml = (v) =>
  `${v ?? ""}`
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Fills {{name}}: escaped, unless the name ends in _html
const fill = (text, vars) =>
  text.replace(/{{(\w+)}}/g, (_, key) => (key.endsWith("_html") ? `${vars[key] ?? ""}` : escapeHtml(vars[key])));

const webUrl = (p = "") => `${(process.env.WEB_URL || "http://localhost:5180").replace(/\/+$/, "")}${p}`;

// The company's own sign-in page, the one everyone should bookmark
const signInUrl = (company) => webUrl(`/${company.slug}/login`);

// The company's logo, or its name in its colour
async function logoHtml(company) {
  const logo = company.logo_file_id ? await models.File.findByPk(company.logo_file_id) : null;
  if (logo?.status === "ready") {
    return `<img src="${escapeHtml(storage.publicUrl(logo.path))}" alt="${escapeHtml(company.name)}" style="max-height:44px;max-width:220px;display:block;" />`;
  }
  return `<div style="font-size:20px;font-weight:700;color:${escapeHtml(company.brand_color)};">${escapeHtml(company.name)}</div>`;
}

const button = (company, label, url) =>
  fill(loadTemplates().button, { brand_color: company.brand_color, label, url });

/**
 * Sends one email. Runs as the company (its logo is one of its files).
 * vars: the template's variables; `button: { label, url }` adds the button;
 * `attachments: [{ filename, content, contentType }]` attaches files;
 * `reply_to` sends replies there instead of the company's reply-to.
 * No address (staff without an email): nothing is sent.
 */
async function sendEmail(company, to, key, vars = {}) {
  if (!to) return null;
  const t = loadTemplates();
  const template = t[key];
  if (!template) throw new Error(`No email template "${key}"`);

  const all = {
    company_name: company.name,
    brand_color: company.brand_color,
    sent_by: `Sent by StaFlow for ${company.name}.`,
    ...vars,
    button_html: vars.button ? button(company, vars.button.label, vars.button.url) : "",
  };
  const subject = fill(template.subject, all).replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const body = fill(template.body, all);
  const footer = company.email_footer
    ? escapeHtml(company.email_footer).replace(/\r?\n/g, "<br />")
    : "";
  const html = fill(t.layout, {
    ...all,
    subject,
    logo_html: await logoHtml(company),
    footer_html: footer,
    content_html: body,
  });

  const message = {
    from: { name: vars.from_name || `${company.name} HR`, address: process.env.MAIL_FROM_ADDRESS || "hello@staflow.app" },
    to,
    // vars.reply_to: StaFlow writing as itself (invoices, billing, plans)
    // wants replies, not the company's own reply-to address
    replyTo: vars.reply_to || company.reply_to_email || undefined,
    subject,
    html,
    ...(vars.attachments?.length ? { attachments: vars.attachments } : {}),
  };

  if (process.env.NODE_ENV === "test") {
    outbox.push({ ...message, key, vars });
    return;
  }
  if (process.env.MAIL_DRIVER === "log") return logEmail(message);
  await transport().sendMail(message);
}

// Development without a mail server: saves the email under mail/ and prints
// its links, so invites and resets can be followed by hand
function logEmail(message) {
  const dir = path.join(__dirname, "../../mail");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${`${message.to}`.replace(/[^a-z0-9@.]+/gi, "_")}.html`);
  fs.writeFileSync(file, message.html);
  const links = [...new Set([...message.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")))];
  console.log(`\n✉️  To ${message.to}: ${message.subject}\n   ${file}${links.map((l) => `\n   → ${l}`).join("")}\n`);
}

// Sends without letting a failure affect the request
const sendQuietly = (...args) =>
  sendEmail(...args).catch((e) => console.error(`Email "${args[2]}" failed`, e.message));

module.exports = { sendEmail, sendQuietly, outbox, webUrl, signInUrl, escapeHtml };

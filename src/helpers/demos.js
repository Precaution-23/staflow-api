// 👉 "Book a demo" on the public site.
//
// The form's answers are kept for the admin portal (Demos), emailed to the
// StaFlow team with Reply going to the person, and the person gets an
// email saying we'll be in touch. Public, so rate-limited by IP, with a
// hidden field that only bots fill in.
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const auth = require("./auth");
const { sendQuietly, webUrl, escapeHtml } = require("./email");

const { DemoRequest } = models;

const TEAM_SIZES = ["1-20", "21-50", "51-100", "101-250", "251-500", "500+"];
const STATUSES = ["new", "contacted", "booked", "closed"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const teamEmail = () => process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";
// StaFlow writing as itself, not for a company
const staflow = (replyTo) => ({ name: "StaFlow", brand_color: "#5B4BD6", reply_to_email: replyTo ?? teamEmail() });

const clean = (v, max) => {
  const s = `${v ?? ""}`.trim();
  return s ? s.slice(0, max) : null;
};

async function request(args, { ip } = {}) {
  auth.limit(`demo:${ip}`, { max: 5, minutes: 60 });
  const v = {
    name: clean(args.name, 120),
    email: clean(args.email, 254)?.toLowerCase() ?? null,
    phone: clean(args.phone, 40),
    company_name: clean(args.company_name, 200),
    team_size: clean(args.team_size, 20),
    preferred_time: clean(args.preferred_time, 200),
    message: clean(args.message, 2000),
  };
  const errors = [];
  if (!v.name) errors.push({ field: "name", message: "Your name" });
  if (!v.email || !EMAIL.test(v.email)) errors.push({ field: "email", message: "An email we can reply to" });
  if (!v.company_name) errors.push({ field: "company_name", message: "Your company's name" });
  if (!TEAM_SIZES.includes(v.team_size)) errors.push({ field: "team_size", message: "Choose how many people work there" });
  if (errors.length) throw new RequestError(errors);

  // Filled in only by bots: look as if it worked, keep nothing
  if (clean(args.website, 200)) return true;

  const row = await DemoRequest.create(v);
  const line = (label, value) => (value ? `<tr><td style="padding:4px 16px 4px 0;color:#6b6b76;">${label}</td><td style="padding:4px 0;">${escapeHtml(value)}</td></tr>` : "");
  sendQuietly(staflow(v.email), teamEmail(), "demoRequest", {
    from_name: "StaFlow",
    sent_by: "Sent by StaFlow's website.",
    name: v.name,
    company: v.company_name,
    details_html: `<table style="border-collapse:collapse;">${[
      line("Name", v.name),
      line("Email", v.email),
      line("Phone", v.phone),
      line("Company", v.company_name),
      line("People", v.team_size),
      line("Best time", v.preferred_time),
      line("Message", v.message),
    ].join("")}</table>`,
    button: { label: "Open in the admin portal", url: webUrl(`/admin/demos?open=${row.id}`) },
  });
  sendQuietly(staflow(), v.email, "demoThanks", {
    from_name: "StaFlow",
    sent_by: "Sent by StaFlow.",
    first_name: v.name.split(" ")[0],
    company: v.company_name,
  });
  return true;
}

const list = () => DemoRequest.findAll({ order: [["createdAt", "DESC"]], limit: 500 });

async function update(admin, id, { status, note }) {
  const row = await DemoRequest.findByPk(id);
  if (!row) throw new Error("Demo request not found");
  if (status && !STATUSES.includes(status)) throw new RequestError([{ field: "status", message: "Choose a status" }]);
  await row.update({
    ...(status ? { status } : {}),
    ...(note !== undefined && note !== null ? { admin_note: clean(note, 1000) } : {}),
    admin_name: admin.name,
  });
  return row;
}

module.exports = { request, list, update, TEAM_SIZES, STATUSES };

// 👉 Support requests: the help button on every page.
//
// Anyone signed in can tell the StaFlow team about a problem, ask for a
// feature, ask a question or raise a billing matter, with up to 3
// screenshots or PDFs. The team gets an email (Reply goes to the person)
// and works on it in the admin portal, where they only change its status;
// the person hears by email each time it does. There's no conversation in
// StaFlow: replies, when needed, are ordinary emails.
//
// Each person sees their own requests; the owner and HR (company.settings)
// see all of their company's, so nothing is sent twice. Feature requests
// stay private to the company.
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const auth = require("./auth");
const { storeDocument, checkDocument, fileUrl } = require("./files");
const { sendQuietly, webUrl, adminUrl, escapeHtml } = require("./email");

const { SupportRequest, File, Company } = models;

const KINDS = [
  { key: "problem", title: "Something's not working" },
  { key: "feature", title: "Feature request" },
  { key: "question", title: "Question" },
  { key: "billing", title: "Billing" },
];
const IMPACTS = [
  { key: "blocking", title: "I can't work" },
  { key: "slow", title: "It slows me down" },
  { key: "minor", title: "Minor" },
];
const STATUSES = [
  { key: "new", title: "New" },
  { key: "in_progress", title: "In progress" },
  { key: "waiting", title: "Waiting on you" },
  { key: "done", title: "Done" },
  { key: "wont_do", title: "Won't do" },
];
const MAX_FILES = 3;

const titleOf = (list, key) => list.find((x) => x.key === key)?.title ?? key;
const fail = (field, message) => new RequestError([{ field, message }]);
const clean = (v, max) => {
  const s = `${v ?? ""}`.trim();
  return s ? s.slice(0, max) : null;
};
// SR-0012
const reference = (n) => `SR-${String(n).padStart(4, "0")}`;

const teamEmail = () => process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";
// StaFlow writing as itself, not as the company
const staflow = (replyTo) => ({ name: "StaFlow", brand_color: "#5B4BD6", reply_to_email: replyTo ?? teamEmail() });

// Sees everyone's in the company, not only their own
const seesCompany = (ctx) => ctx.isOwner || ctx.can("company.settings");

/**
 * A new request from whoever's signed in. input: { kind, impact, subject,
 * details, page, device, files: [{ file_name, file_type, data }] }
 */
async function create(ctx, input) {
  auth.limit(`support:${ctx.user.id}`, { max: 10, minutes: 60 });
  const v = {
    kind: clean(input.kind, 20),
    impact: clean(input.impact, 20),
    subject: clean(input.subject, 150),
    details: clean(input.details, 5000),
    page: clean(input.page, 500),
    device: clean(input.device, 300),
  };
  const files = input.files ?? [];
  const errors = [];
  if (!KINDS.some((k) => k.key === v.kind)) errors.push({ field: "kind", message: "Choose what it's about" });
  if (v.kind === "problem" && !IMPACTS.some((i) => i.key === v.impact)) errors.push({ field: "impact", message: "Choose how much it affects you" });
  if (v.kind !== "problem") v.impact = null;
  if (!v.subject) errors.push({ field: "subject", message: "Give it a subject" });
  if (!v.details) errors.push({ field: "details", message: "Tell us a little more" });
  if (files.length > MAX_FILES) errors.push({ field: "files", message: `Attach up to ${MAX_FILES} files` });
  else files.forEach((f, i) => errors.push(...checkDocument("support", f, { field: `files_${i}`, label: f.file_name || "The file" })));
  if (errors.length) throw new RequestError(errors);

  const company = ctx.company;
  // Every file was checked above, so storing them won't fail half way
  const stored = [];
  for (const f of files) stored.push(await storeDocument("support", f, { field: "file", uploadedBy: ctx.user.id }));
  const [{ n }] = await sequelize.query("SELECT nextval('support_request_numbers') AS n", { type: sequelize.QueryTypes.SELECT });
  const row = await SupportRequest.create({
    ...v,
    number: Number(n),
    user_id: ctx.user.id,
    requester_name: ctx.user.fullName(),
    requester_email: ctx.user.email,
    file_ids: stored.map((f) => f.id),
  });

  const line = (label, value) =>
    value ? `<tr><td style="padding:4px 16px 4px 0;color:#6b6b76;vertical-align:top;">${label}</td><td style="padding:4px 0;">${escapeHtml(value)}</td></tr>` : "";
  sendQuietly(staflow(ctx.user.email), teamEmail(), "supportRequest", {
    from_name: "StaFlow",
    sent_by: "Sent by StaFlow's help button.",
    reference: reference(row.number),
    kind: titleOf(KINDS, row.kind),
    company: company.name,
    subject: row.subject,
    details_html: `<table style="border-collapse:collapse;">${[
      line("From", `${row.requester_name} (${row.requester_email})`),
      line("Company", `${company.name} (${company.slug})`),
      line("About", titleOf(KINDS, row.kind)),
      line("Affects them", row.impact ? titleOf(IMPACTS, row.impact) : null),
      line("Page", row.page),
      line("Device", row.device),
      line("Files", files.length ? `${files.length} attached, in the admin portal` : null),
    ].join("")}</table><p style="white-space:pre-line;">${escapeHtml(row.details)}</p>`,
    button: { label: "Open in the admin portal", url: adminUrl(`/support?open=${row.id}`) },
  });
  sendQuietly(staflow(), row.requester_email, "supportReceived", {
    from_name: "StaFlow",
    sent_by: "Sent by StaFlow.",
    first_name: ctx.user.first_name,
    reference: reference(row.number),
    subject: row.subject,
    button: { label: "See your requests", url: webUrl("/support") },
  });
  return row;
}

// Whoever's signed in: their own, or all of the company's for the owner
// and HR. RLS keeps them to the company.
async function list(ctx, { everyone = false } = {}) {
  const where = everyone && seesCompany(ctx) ? {} : { user_id: ctx.user.id };
  return SupportRequest.findAll({ where, order: [["createdAt", "DESC"]], limit: 500 });
}

// 👉 Attachments, as { id, name, type, size, url } with short-lived links.
// Runs as the request's company (the admin portal belongs to none).
async function attachments(request) {
  const ids = request.file_ids ?? [];
  if (!ids.length) return [];
  const read = async () => {
    const files = await File.findAll({ where: { id: ids } });
    return Promise.all(
      ids
        .map((id) => files.find((f) => Number(f.id) === Number(id)))
        .filter(Boolean)
        .map(async (f) => ({ id: f.id, name: f.original_name, type: f.content_type, size: f.size, url: await fileUrl(f) })),
    );
  };
  return tenancy.companyId() ? read() : tenancy.runAs({ ...tenancy.current(), companyId: Number(request.company_id) }, read);
}

// 👉 The admin portal

const plain = (r) => ({ ...r, created_at: new Date(r.created_at).toISOString(), status_changed_at: r.status_changed_at ? new Date(r.status_changed_at).toISOString() : null });

const adminList = async (id = null) =>
  (
    await sequelize.query("SELECT * FROM staflow_support_requests(:id)", {
      replacements: { id: id ? Number(id) : null },
      type: sequelize.QueryTypes.SELECT,
    })
  ).map(plain);

async function adminFind(id) {
  const [row] = await adminList(id);
  if (!row) throw new Error("Support request not found");
  return row;
}

/**
 * The team changes a request's status (the person is emailed) or its
 * private note (they aren't).
 */
async function adminUpdate(admin, id, { status, note }) {
  const found = await adminFind(id);
  if (status && !STATUSES.some((s) => s.key === status)) throw fail("status", "Choose a status");
  const changed = !!status && status !== found.status;
  await tenancy.runAs({ ...tenancy.current(), companyId: Number(found.company_id) }, async () => {
    const r = await SupportRequest.findByPk(found.id);
    await r.update({
      ...(changed ? { status, status_changed_at: new Date() } : {}),
      ...(note !== undefined && note !== null ? { admin_note: clean(note, 1000) } : {}),
      admin_name: admin.name,
    });
    if (changed && status !== "new") {
      const company = await Company.findByPk(found.company_id);
      sendQuietly(staflow(), found.requester_email, "supportStatus", {
        from_name: "StaFlow",
        sent_by: `Sent by StaFlow to ${company?.name ?? found.company_name}.`,
        first_name: `${found.requester_name}`.split(" ")[0],
        reference: reference(found.number),
        subject: found.subject,
        status: titleOf(STATUSES, status),
        status_text_html: STATUS_TEXT[status] ?? "",
        button: { label: "See your requests", url: webUrl("/support") },
      });
    }
  });
  return adminFind(id);
}

// What each status means for the person, in their email
const STATUS_TEXT = {
  in_progress: "<p>We're working on it now and will let you know when it's done.</p>",
  waiting: "<p>We need a little more from you before we can go on. Please reply to this email with the details.</p>",
  done: "<p>It's done. If anything still isn't right, reply to this email and we'll pick it up again.</p>",
  wont_do: "<p>We've looked at it carefully and won't be going ahead with it for now. Reply to this email if you'd like to know more.</p>",
};

module.exports = { KINDS, IMPACTS, STATUSES, MAX_FILES, reference, seesCompany, create, list, attachments, adminList, adminFind, adminUpdate };

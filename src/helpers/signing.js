const moment = require("moment");
const { Op } = require("sequelize");
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const storage = require("../utils/storage");
const RequestError = require("../utils/RequestError");
const { objectPath, deleteFile } = require("./files");
const { inspectPdf, buildCompletedPdf, sha256 } = require("./signingPdf");
const { managerOf } = require("./orgChart");
const { withSubDepartments } = require("./documents");
const { sendQuietly, webUrl, escapeHtml } = require("./email");
const { push } = require("./push");
const outsideLinks = require("./signingOutside");

const { SigningRequest, SigningSigner, SigningField, UserSignature, File, User, DepartmentMember, DocumentCategory, PersonalDocument, Company } =
  models;

// Document signing, ported from yep-api's helpers/signing.js: PDFs sent to
// people to fill in and sign. See the signing migration for the tables.
//
// Whoever has signing.send sets a PDF up (parts and fields), sends it and
// follows it. Each person it's sent to fills in their part once it's their
// turn. When everyone has finished, the values are written into the PDF with
// a signing record page, and a copy goes into each employee's personal
// documents.

const FIELD_TYPES = ["signature", "initials", "full_name", "date", "text", "checkbox"];
const SIGNATURE_TYPES = ["signature", "initials"];
const ROLE_KINDS = ["employee", "manager", "hr", "other", "outside"];
const SIGNING_ORDERS = ["in_order", "any_order"];
const MAX_ROLES = 6;
const MAX_FIELDS = 150;
const MAX_RECIPIENTS = 300;
const MAX_TEXT = 1000;
const MAX_NAME = 200;
const MAX_SIGNATURE_KB = 500;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
// Automatic reminders: this many days after someone was asked
const REMINDER_DAYS = [3, 7];

const FIELD_LABELS = {
  signature: "Signature",
  initials: "Initials",
  full_name: "Full name",
  date: "Date",
  text: "Text",
  checkbox: "Checkbox",
};

const DEFAULT_ROLES = [{ key: "employee", label: "Employee", kind: "employee" }];

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const signUrl = (id) => webUrl(`/documents/sign/${id}`);
const trackUrl = (id) => webUrl(`/documents/signing/${id}`);
const firstName = (s) => `${s.name}`.split(" ")[0] || "there";
// A moment's date where the company is, as YYYY-MM-DD
const dateIn = (company, when) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: company?.timezone || "Africa/Accra" }).format(new Date(when));

// ---------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------

const readFile = (file) => storage.read(file.bucket, file.path);

// Stores a PDF the API made (a finished copy) and returns its files row
async function storePdf(buffer, { area, ownerType, ownerId = null, name, uploadedBy }) {
  const filePath = objectPath(tenancy.companyId(), area, ownerId, "pdf");
  await storage.put("private", filePath, buffer, "application/pdf");
  return File.create({
    bucket: "private",
    path: filePath,
    area,
    owner_type: ownerType,
    owner_id: ownerId,
    original_name: `${name}`.substring(0, 255),
    content_type: "application/pdf",
    size: buffer.length,
    status: "ready",
    uploaded_by: uploadedBy,
  });
}

// Deletes a PDF once nothing uses it any more (copies and templates share
// the original)
async function releaseFile(fileId) {
  if (!fileId) return;
  const users = await SigningRequest.count({ where: { [Op.or]: [{ file_id: fileId }, { completed_file_id: fileId }] } });
  if (!users) await deleteFile(await File.findByPk(fileId));
}

/**
 * A new draft from a finished upload: reads the PDF's pages and its own form
 * boxes, which become the Employee part's fields.
 */
async function createDraft(ctx, { file_id, title }) {
  const name = `${title ?? ""}`.trim();
  if (!name) throw fail("title", "Give it a title");
  if (name.length > 200) throw fail("title", "Use 200 characters or fewer");

  const file = blank(file_id) ? null : await File.findByPk(file_id);
  const usable =
    file && file.area === "signing" && file.status === "ready" && Number(file.uploaded_by) === Number(ctx.user.id);
  if (!usable || (await SigningRequest.count({ where: { file_id: file.id } }))) throw fail("file_id", "Upload the PDF again");

  const buffer = await readFile(file);
  let inspected;
  try {
    inspected = await inspectPdf(buffer);
  } catch (e) {
    await deleteFile(file);
    throw fail("file_id", e.message);
  }

  return sequelize.transaction(async (transaction) => {
    const request = await SigningRequest.create(
      {
        status: "draft",
        title: name,
        file_id: file.id,
        file_sha256: sha256(buffer),
        pages: inspected.pages,
        roles: DEFAULT_ROLES,
        created_by: ctx.user.id,
      },
      { transaction },
    );
    const companyId = tenancy.companyId();
    await SigningField.bulkCreate(
      inspected.fields.map((f, i) => ({
        ...f,
        company_id: companyId,
        request_id: request.id,
        role_key: DEFAULT_ROLES[0].key,
        required: f.type !== "checkbox",
        position: i,
      })),
      { transaction },
    );
    return request;
  });
}

const FIELD_COPY = ["role_key", "type", "label", "required", "page", "x", "y", "width", "height", "position"];

/**
 * Copies a request's setup (PDF, parts, fields, settings) into a new one
 * with this status: "Save as template" and "Use template". Values aren't
 * copied.
 */
async function copySetup(ctx, source, status, title = source.title, transaction = null) {
  const run = async (t) => {
    const copy = await SigningRequest.create(
      {
        status,
        title,
        message: source.message,
        file_id: source.file_id,
        file_sha256: source.file_sha256,
        pages: source.pages,
        roles: source.roles,
        signing_order: source.signing_order,
        allow_decline: source.allow_decline,
        category_id: source.category_id,
        template_id: source.status === "template" ? source.id : source.template_id,
        created_by: ctx.user.id,
      },
      { transaction: t },
    );
    const fields = await SigningField.findAll({ where: { request_id: source.id }, order: [["position", "ASC"], ["id", "ASC"]], transaction: t });
    const companyId = tenancy.companyId();
    await SigningField.bulkCreate(
      fields.map((f) => ({ ...Object.fromEntries(FIELD_COPY.map((k) => [k, f[k]])), company_id: companyId, request_id: copy.id })),
      { transaction: t },
    );
    return copy;
  };
  return transaction ? run(transaction) : sequelize.transaction(run);
}

// ---------------------------------------------------------------------------
// Checking the setup: parts, fields and settings
// ---------------------------------------------------------------------------

// Parts: [{ key, label, kind }]. Keys come from the browser and are kept
// short and plain.
function checkRoles(input) {
  const roles = (input || []).map((r, i) => {
    const key = `${r.key ?? ""}`.trim();
    const label = `${r.label ?? ""}`.trim();
    if (!/^[a-z0-9_-]{1,40}$/i.test(key)) throw fail("roles", `Part ${i + 1} has an invalid key`);
    if (!label) throw fail("roles", `Part ${i + 1} needs a name, e.g. Employee`);
    if (label.length > 100) throw fail("roles", `"${label}": keep the name to 100 characters`);
    if (!ROLE_KINDS.includes(r.kind)) throw fail("roles", `"${label}": choose who fills it in`);
    return { key, label, kind: r.kind };
  });
  if (!roles.length) throw fail("roles", "Add at least one part");
  if (roles.length > MAX_ROLES) throw fail("roles", `Add up to ${MAX_ROLES} parts`);
  if (new Set(roles.map((r) => r.key)).size !== roles.length) throw fail("roles", "Part keys must be different");
  if (new Set(roles.map((r) => r.label.toLowerCase())).size !== roles.length) {
    throw fail("roles", "Give each part a different name");
  }
  return roles;
}

// Fields: [{ role_key, type, label, required, page, x, y, width, height }]
function checkFields(input, roles, pages) {
  const list = input || [];
  if (list.length > MAX_FIELDS) throw fail("fields", `Add up to ${MAX_FIELDS} fields`);
  const keys = new Set(roles.map((r) => r.key));

  return list.map((f, i) => {
    const name = `Field ${i + 1}`;
    if (!FIELD_TYPES.includes(f.type)) throw fail("fields", `${name}: unknown type`);
    if (!keys.has(f.role_key)) throw fail("fields", `${name} isn't in any part`);
    const page = Number(f.page);
    if (!Number.isInteger(page) || page < 1 || page > pages.length) throw fail("fields", `${name} is on a page the PDF doesn't have`);
    const box = { x: Number(f.x), y: Number(f.y), width: Number(f.width), height: Number(f.height) };
    if (Object.values(box).some((v) => !Number.isFinite(v))) throw fail("fields", `${name} has no position`);
    // A little slack for rounding in the browser
    const inside =
      box.x >= -0.001 &&
      box.y >= -0.001 &&
      box.width > 0.005 &&
      box.height > 0.005 &&
      box.x + box.width <= 1.001 &&
      box.y + box.height <= 1.001;
    if (!inside) throw fail("fields", `${name} is outside the page`);
    const x = Math.max(0, box.x);
    const y = Math.max(0, box.y);
    return {
      role_key: f.role_key,
      type: f.type,
      label: blank(f.label) ? null : `${f.label}`.trim().substring(0, 200),
      required: f.required !== false,
      page,
      x,
      y,
      width: Math.min(box.width, 1 - x),
      height: Math.min(box.height, 1 - y),
      position: i,
    };
  });
}

// Title, message, due date, order, declining. Only the ones sent.
function checkSettings(input) {
  const out = {};
  if (input.title !== undefined) {
    out.title = `${input.title ?? ""}`.trim();
    if (!out.title) throw fail("title", "Give it a title");
    if (out.title.length > 200) throw fail("title", "Use 200 characters or fewer");
  }
  if (input.message !== undefined) {
    out.message = blank(input.message) ? null : `${input.message}`.trim();
    if (out.message && out.message.length > 2000) throw fail("message", "Use 2000 characters or fewer");
  }
  if (input.due_date !== undefined) {
    out.due_date = blank(input.due_date) ? null : `${input.due_date}`;
    if (out.due_date && !moment(out.due_date, "YYYY-MM-DD", true).isValid()) throw fail("due_date", "Choose a date");
  }
  if (input.signing_order !== undefined) {
    out.signing_order = blank(input.signing_order) ? null : input.signing_order;
    if (out.signing_order && !SIGNING_ORDERS.includes(out.signing_order)) throw fail("signing_order", "Choose an order");
  }
  if (input.allow_decline !== undefined && input.allow_decline !== null) out.allow_decline = !!input.allow_decline;
  return out;
}

// What's missing before it can be sent; empty when it's ready
function readinessProblems(request, fields) {
  const problems = [];
  if (!SIGNING_ORDERS.includes(request.signing_order)) problems.push("Choose whether people fill it in order or in any order.");
  if (!fields.length) problems.push("Add at least one field.");
  for (const role of request.roles) {
    if (!fields.some((f) => f.role_key === role.key)) problems.push(`${role.label} has no fields. Add some or remove the part.`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Who fills in each part
// ---------------------------------------------------------------------------

// The part that can go to many people at once (one copy each): the first
// Employee part, or failing that the first Outside part. Every other part is
// one person; a Manager part left empty is each employee's own manager.
const recipientRole = (roles) => roles.find((r) => r.kind === "employee") || roles.find((r) => r.kind === "outside") || null;

const ids = (list) => [...new Set((list || []).filter((v) => !blank(v)).map(Number))];
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254;

// People outside the company, typed in: [{ name, email }], each email once
function checkOutside(list, role) {
  const out = new Map();
  for (const p of list || []) {
    const name = `${p?.name ?? ""}`.trim();
    const email = `${p?.email ?? ""}`.trim().toLowerCase();
    if (!name && !email) continue;
    if (!isEmail(email)) throw fail("signers", `${name || email || "Someone"} in ${role.label} needs an email address`);
    if (!name) throw fail("signers", `Add a name for ${email} in ${role.label}`);
    if (name.length > 200) throw fail("signers", `${email}: keep the name to 200 characters`);
    if (!out.has(email)) out.set(email, { name, email });
  }
  return [...out.values()];
}

// Someone with an active account here signs in instead of using a link
async function checkNotMembers(emails, field) {
  if (!emails.length) return;
  const member = await User.findOne({
    where: { status: "active", [Op.and]: [sequelize.where(sequelize.fn("lower", sequelize.col("email")), { [Op.in]: emails })] },
  });
  if (member) throw fail(field, `${member.fullName()} (${member.email}) has a StaFlow account here. Choose them as a person instead.`);
}

/**
 * Works out the signers of each copy. `input`: [{ role_key, user_id,
 * user_ids, department_ids, outside }]:
 * - an Employee part: user_ids and department_ids (sub-departments included)
 * - an Outside part: outside, [{ name, email }]; several only when it's the
 *   part that goes to many people
 * - any other part: user_id
 * Returns an array of copies, each an array of signer rows in part order.
 */
async function checkSigners(request, input) {
  const given = new Map((input || []).map((s) => [s.role_key, s]));
  const recipient = recipientRole(request.roles);
  const autoManagers = recipient?.kind === "employee";

  // 👉 One person per other part (a Manager part may be left empty)
  const fixed = new Map();
  for (const role of request.roles) {
    if (role === recipient) continue;
    const s = given.get(role.key) ?? {};
    if (role.kind === "outside") {
      const list = checkOutside(s.outside, role);
      if (list.length > 1) throw fail("signers", `Choose one person for ${role.label}`);
      if (list.length) fixed.set(role.key, { outside: list[0] });
    } else {
      const chosen = ids([s.user_id]);
      if (chosen.length) fixed.set(role.key, { userId: chosen[0] });
    }
    if (!fixed.has(role.key) && !(role.kind === "manager" && autoManagers)) throw fail("signers", `Choose who fills in ${role.label}`);
  }
  const keyOf = (p) => (p.outside ? `e:${p.outside.email}` : `u:${p.userId}`);
  const fixedKeys = new Set([...fixed.values()].map(keyOf));
  if (fixedKeys.size !== fixed.size) throw fail("signers", "One person can't fill in two parts of the same document");

  // 👉 The part that goes to many people; anyone filling a fixed part is left out
  let recipients = [];
  if (recipient) {
    const s = given.get(recipient.key) ?? {};
    if (recipient.kind === "outside") {
      recipients = checkOutside(s.outside, recipient).map((outside) => ({ outside }));
    } else {
      let recipientIds = ids([...(s.user_ids || []), s.user_id]);
      const departmentIds = ids(s.department_ids);
      if (departmentIds.length) {
        const members = await DepartmentMember.findAll({
          where: { department_id: await withSubDepartments(departmentIds) },
          attributes: ["user_id"],
        });
        recipientIds = ids([...recipientIds, ...members.map((m) => m.user_id)]);
      }
      recipients = recipientIds.map((userId) => ({ userId }));
    }
    recipients = recipients.filter((p) => !fixedKeys.has(keyOf(p)));
    if (!recipients.length) throw fail("signers", `Choose who fills in ${recipient.label}`);
    if (recipients.length > MAX_RECIPIENTS) throw fail("signers", `Send to up to ${MAX_RECIPIENTS} people at a time`);
  }

  // 👉 Managers, and everyone's accounts
  const autoManager = request.roles.filter((r) => r.kind === "manager" && !fixed.has(r.key));
  const managers = new Map();
  if (autoManager.length) for (const p of recipients) managers.set(p.userId, await managerOf(p.userId));
  const people = [...recipients, ...fixed.values()];
  const userIds = ids([...people.map((p) => p.userId), ...managers.values()]);
  const users = new Map((await User.findAll({ where: { id: userIds } })).map((u) => [u.id, u]));

  await checkNotMembers(people.filter((p) => p.outside).map((p) => p.outside.email), "signers");

  const noManager = recipients.filter((p) => managers.has(p.userId) && !managers.get(p.userId));
  if (noManager.length) {
    const names = noManager.slice(0, 3).map((p) => users.get(p.userId)?.fullName() ?? "Someone");
    const more = noManager.length > 3 ? ` and ${noManager.length - 3} more` : "";
    throw fail(
      "signers",
      `${names.join(", ")}${more} ${noManager.length === 1 ? "has" : "have"} no manager. Give their department a lead, or choose who fills in ${autoManager[0].label}.`,
    );
  }

  // A signer row for a person in a part
  const rowFor = (role, i, p) => {
    const base = {
      role_key: role.key,
      role_label: role.label,
      // In order: one turn per part. Any order: everyone at once.
      sign_order: request.signing_order === "in_order" ? i + 1 : 1,
      status: "waiting",
    };
    if (p.outside) return { ...base, user_id: null, name: p.outside.name, email: p.outside.email, outside: true };
    const u = users.get(Number(p.userId));
    if (!u) throw fail("signers", `Someone chosen for ${role.label} wasn't found`);
    if (u.status !== "active") throw fail("signers", `${u.fullName()} can't sign in yet, so can't fill in ${role.label}. Add them by email as someone outside the company instead.`);
    if (u.signs_in === false) throw fail("signers", `${u.fullName()} can't sign in yet, so can't fill in ${role.label}. Email them a sign-in link from their profile first.`);
    return { ...base, user_id: u.id, name: u.fullName(), email: u.email, outside: false };
  };

  const build = (recipientPerson) => {
    const used = new Set();
    const rows = request.roles.map((role, i) => {
      let p;
      if (role === recipient) p = recipientPerson;
      else if (fixed.has(role.key)) p = fixed.get(role.key);
      else p = { userId: managers.get(recipientPerson.userId) };
      const row = rowFor(role, i, p);
      const key = keyOf(p);
      if (used.has(key)) {
        const whose = recipientPerson ? rowFor(recipient, 0, recipientPerson).name : null;
        throw fail("signers", `${row.name} would fill in two parts of ${whose ? `${whose}'s` : "one"} copy. Choose someone else for one of them.`);
      }
      used.add(key);
      return row;
    });
    return rows;
  };

  return recipient ? recipients.map(build) : [build(null)];
}

// ---------------------------------------------------------------------------
// Turns and emails
// ---------------------------------------------------------------------------

// Opens the next turn: every waiting signer with the lowest sign_order
// becomes pending. Returns the signers whose turn it now is.
async function openNextTurn(request, transaction) {
  const signers = await SigningSigner.findAll({
    where: { request_id: request.id },
    order: [["sign_order", "ASC"], ["id", "ASC"]],
    transaction,
  });
  if (signers.some((s) => s.status === "pending")) return [];
  const waiting = signers.filter((s) => s.status === "waiting");
  if (!waiting.length) return [];
  const turn = waiting[0].sign_order;
  const next = waiting.filter((s) => s.sign_order === turn);
  const now = new Date();
  for (const s of next) await s.update({ status: "pending", notified_at: now }, { transaction });
  return next;
}

const dueText = (request) => (request.due_date ? moment(request.due_date, "YYYY-MM-DD").format("ddd D MMM YYYY") : null);
const paragraph = (text) => (text ? `<p>${escapeHtml(text).replace(/\r?\n/g, "<br />")}</p>` : "");

// Asks each signer whose turn it is (or reminds them). People outside the
// company get their private link, which then works for another 30 days.
async function askSigners(company, request, signers, { reminder = false, sender = null } = {}) {
  const due = dueText(request);
  // (people outside the company have no StaFlow to open)
  push(signers.filter((s) => !s.outside).map((s) => s.user_id), "signing", {
    title: reminder ? "Still to sign" : "Document to sign",
    body: `You have a document to sign${due ? ` by ${due}` : ""}`,
    url: `/documents/sign/${request.id}`,
  });
  for (const s of signers) {
    if (!s.email) continue;
    if (s.outside) await s.update({ link_expires_at: outsideLinks.linkUntil() });
    const template = s.outside ? (reminder ? "signingReminderOutside" : "signingRequestOutside") : reminder ? "signingReminder" : "signingRequest";
    sendQuietly(company, s.email, template, {
      first_name: firstName(s),
      title: request.title,
      sender: sender ?? `${company.name} HR`,
      message_html: reminder ? "" : paragraph(request.message),
      due_html: due ? `<p>Please complete it by <strong>${escapeHtml(due)}</strong>.</p>` : "",
      button: { label: "Open and sign", url: s.outside ? outsideLinks.linkUrl(s) : signUrl(request.id) },
    });
  }
}

const senderOf = async (request) => (request.created_by ? User.findByPk(request.created_by) : null);

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * Sends a draft: creates the signers and opens the first turn. With several
 * people in the Employee part, the draft becomes the first person's copy and
 * the others get copies of it, sharing the original PDF; batch_id ties them
 * together. `categoryId`: where finished copies go in employees' personal
 * documents (null: no category). Returns the draft, now sent.
 */
async function sendRequest(ctx, request, { signers: input, category_id }) {
  if (request.status !== "draft") throw new Error("This document has already been sent");
  const fields = await SigningField.findAll({ where: { request_id: request.id }, order: [["position", "ASC"], ["id", "ASC"]] });
  const problems = readinessProblems(request, fields);
  if (problems.length) throw fail("signers", problems[0]);

  let categoryId = null;
  if (!blank(category_id)) {
    const category = await DocumentCategory.findByPk(category_id);
    if (!category) throw fail("category_id", "Choose a category from the list");
    categoryId = category.id;
  }
  const copies = await checkSigners(request, input);

  const opened = await sequelize.transaction(async (transaction) => {
    const now = new Date();
    const batchId = copies.length > 1 ? request.id : null;
    const companyId = tenancy.companyId();
    await request.update({ category_id: categoryId }, { transaction });
    const turns = [];
    for (const [i, signers] of copies.entries()) {
      const copy = i === 0 ? request : await copySetup(ctx, request, "draft", request.title, transaction);
      if (i > 0) await copy.update({ due_date: request.due_date, template_id: request.template_id }, { transaction });
      await SigningSigner.bulkCreate(
        signers.map((r) => ({ ...r, company_id: companyId, request_id: copy.id })),
        { transaction },
      );
      await copy.update({ status: "sent", sent_at: now, batch_id: batchId, created_by: request.created_by }, { transaction });
      turns.push({ copy, signers: await openNextTurn(copy, transaction) });
    }
    return turns;
  });

  const sender = ctx.user.fullName();
  for (const t of opened) await askSigners(ctx.company, t.copy, t.signers, { sender });
  return request.reload();
}

// The parts a template sent automatically (by onboarding) may have: each is
// filled by someone the caller works out
const AUTO_KINDS = ["employee", "manager", "hr"];

// Why a template can't be sent automatically, or null
function autoSendProblem(template) {
  if (!template || template.status !== "template") return "Choose a signing template";
  const kinds = template.roles.map((r) => r.kind);
  const other = template.roles.find((r) => !AUTO_KINDS.includes(r.kind));
  if (other) return `"${template.title}" has a ${other.label} part, which can only be filled in by someone you choose when sending`;
  if (new Set(kinds).size !== kinds.length) return `"${template.title}" has two parts of the same kind`;
  return null;
}

/**
 * Sends a copy of a template now, to people worked out by the caller
 * (onboarding). people: { employee, manager, hr }, each { user, email? }.
 * Someone who hasn't joined yet (an invited account) signs through a
 * private link sent to `email` (or their account's), and the signed copy is
 * still filed in their personal documents. Returns the sent request.
 */
async function sendFromTemplate(ctx, template, { title, people, dueDate = null }) {
  const problem = autoSendProblem(template);
  if (problem) throw new Error(problem);
  const fields = await SigningField.findAll({ where: { request_id: template.id } });
  const problems = readinessProblems(template, fields);
  if (problems.length) throw new Error(`"${template.title}": ${problems[0]}`);

  const rows = template.roles.map((role, i) => {
    const p = people[role.kind];
    if (!p?.user) throw new Error(`Nobody to fill in ${role.label}`);
    const outside = p.user.status !== "active";
    if (p.user.status === "disabled") throw new Error(`${p.user.fullName()} can't sign in, so can't fill in ${role.label}`);
    return {
      role_key: role.key,
      role_label: role.label,
      sign_order: template.signing_order === "in_order" ? i + 1 : 1,
      status: "waiting",
      user_id: p.user.id,
      name: p.user.fullName(),
      email: (outside && p.email) || p.user.email,
      outside,
    };
  });
  const ids = rows.map((r) => r.user_id);
  if (new Set(ids).size !== ids.length) {
    const twice = rows.find((r, i) => ids.indexOf(r.user_id) !== i);
    throw new Error(`${twice.name} would fill in two parts of "${template.title}"`);
  }

  const { copy, opened } = await sequelize.transaction(async (transaction) => {
    const created = await copySetup(ctx, template, "draft", title.substring(0, 200), transaction);
    await SigningSigner.bulkCreate(
      rows.map((r) => ({ ...r, company_id: tenancy.companyId(), request_id: created.id })),
      { transaction },
    );
    await created.update({ status: "sent", sent_at: new Date(), due_date: dueDate }, { transaction });
    return { copy: created, opened: await openNextTurn(created, transaction) };
  });
  await askSigners(ctx.company, copy, opened, { sender: ctx.user.fullName() });
  return copy;
}

// ---------------------------------------------------------------------------
// Opening and filling in
// ---------------------------------------------------------------------------

/**
 * Whether the signed-in person can open a request, and as whom: people with
 * signing.send open everything; a signer, once it's their turn (and after).
 * Returns { request, signer, sender } or throws.
 */
async function openFor(ctx, id) {
  const request = blank(id) ? null : await SigningRequest.findByPk(id);
  if (!request) throw new Error("Document not found");
  const sender = ctx.can("signing.send");
  const signer = ["template", "draft"].includes(request.status)
    ? null
    : await SigningSigner.findOne({ where: { request_id: request.id, user_id: ctx.user.id } });
  if (sender) return { request, signer, sender };
  if (!signer) throw new Error("This document wasn't sent to you");
  if (signer.status === "waiting" && request.status === "sent") throw new Error("It isn't your turn to open this document yet");
  return { request, signer, sender };
}

// Checks one value against its field. Returns { value, signature_method }.
function checkValue(field, input) {
  const name = field.label || FIELD_LABELS[field.type];
  const raw = input?.value;
  if (blank(raw) || (field.type === "checkbox" && `${raw}` !== "true")) {
    if (field.required) throw fail("values", field.type === "checkbox" ? `Tick "${name}"` : `Fill in "${name}"`);
    return { value: field.type === "checkbox" ? "false" : null, signature_method: null };
  }

  const text = `${raw}`.trim();
  switch (field.type) {
    case "full_name":
      if (text.length > MAX_NAME) throw fail("values", `"${name}" is too long`);
      return { value: text, signature_method: null };
    case "text":
      if (text.length > MAX_TEXT) throw fail("values", `"${name}": keep it to ${MAX_TEXT} characters`);
      return { value: text, signature_method: null };
    case "date":
      if (!moment(text, "YYYY-MM-DD", true).isValid()) throw fail("values", `"${name}" needs a date`);
      return { value: text, signature_method: null };
    case "checkbox":
      return { value: "true", signature_method: null };
    case "signature":
    case "initials": {
      const match = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(text);
      const buffer = match ? Buffer.from(match[1], "base64") : null;
      if (!buffer || !buffer.subarray(0, 4).equals(PNG_MAGIC)) throw fail("values", `"${name}" isn't a signature image`);
      if (buffer.length > MAX_SIGNATURE_KB * 1024) throw fail("values", `"${name}" is too large`);
      return { value: text, signature_method: input.signature_method === "type" ? "type" : "draw" };
    }
    default:
      throw fail("values", `"${name}" has an unknown type`);
  }
}

// Notes when a signer first opens it, and from where
async function markViewed(signer, meta) {
  if (signer.viewed_at || signer.status !== "pending") return;
  await signer.update({ viewed_at: new Date(), ip: meta.ip || null, user_agent: meta.userAgent || null });
}

const statusMessage = (request) =>
  ({
    completed: "This document has already been completed",
    declined: "This document was declined",
    cancelled: "This document was cancelled",
    draft: "This document hasn't been sent yet",
    template: "This is a template",
  })[request.status] || "This document can't be filled in now";

/**
 * Saves a signer's values and moves the request on. `values`:
 * [{ field_id, value, signature_method }]; meta: { ip, userAgent }.
 */
async function submitValues(ctx, request, signer, values, meta) {
  if (request.status !== "sent") throw new Error(statusMessage(request));
  if (signer.status === "completed") throw new Error("You've already completed this document");
  if (signer.status !== "pending") throw new Error("It isn't your turn yet");

  const mine = await SigningField.findAll({ where: { request_id: request.id, role_key: signer.role_key } });
  const given = new Map((values || []).map((v) => [String(v.field_id), v]));
  for (const id of given.keys()) {
    if (!mine.some((f) => String(f.id) === id)) throw fail("values", "A value was given for a field that isn't yours");
  }
  const checked = mine.map((f) => ({ field: f, ...checkValue(f, given.get(String(f.id))) }));

  const opened = await sequelize.transaction(async (transaction) => {
    // Lock the request, so two people finishing at once don't both open the
    // next turn
    const locked = await SigningRequest.findByPk(request.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (locked.status !== "sent") throw new Error(statusMessage(locked));
    const fresh = await SigningSigner.findByPk(signer.id, { transaction });
    if (fresh.status !== "pending") throw new Error("You've already completed this document");

    const now = new Date();
    for (const c of checked) {
      await c.field.update({ value: c.value, signature_method: c.signature_method, filled_at: c.value ? now : null }, { transaction });
    }
    await fresh.update(
      {
        status: "completed",
        completed_at: now,
        viewed_at: fresh.viewed_at || now,
        ip: meta.ip || fresh.ip,
        user_agent: meta.userAgent || fresh.user_agent,
      },
      { transaction },
    );
    return openNextTurn(locked, transaction);
  });

  const sender = await senderOf(request);
  await askSigners(ctx.company, request, opened, { sender: sender?.fullName() });
  await finishIfDone(ctx.company, request.id).catch((e) => console.error(`Signing request ${request.id}: finishing failed`, e));
  return request.reload();
}

// Saves someone's signature and/or initials for next time
async function saveSignature(userId, { signature, initials }) {
  const check = (v, type) => (blank(v) ? null : checkValue({ type, label: FIELD_LABELS[type], required: true }, { value: v }).value);
  const values = {};
  if (signature !== undefined) values.signature = check(signature, "signature");
  if (initials !== undefined) values.initials = check(initials, "initials");
  const [row] = await UserSignature.findOrCreate({ where: { user_id: userId }, defaults: values });
  return row.update(values);
}

// ---------------------------------------------------------------------------
// Declining, cancelling, reminding and reassigning
// ---------------------------------------------------------------------------

async function declineRequest(ctx, request, signer, reason, meta) {
  if (!request.allow_decline) throw new Error("This document can't be declined. Talk to whoever sent it if there's a problem");
  if (request.status !== "sent") throw new Error(statusMessage(request));
  if (signer.status !== "pending") throw new Error("It isn't your turn yet");
  const why = `${reason ?? ""}`.trim();
  if (!why) throw fail("reason", "Say why you're declining");
  if (why.length > 2000) throw fail("reason", "Use 2000 characters or fewer");

  await sequelize.transaction(async (transaction) => {
    const now = new Date();
    await signer.update(
      {
        status: "declined",
        declined_at: now,
        decline_reason: why,
        viewed_at: signer.viewed_at || now,
        ip: meta.ip || signer.ip,
        user_agent: meta.userAgent || signer.user_agent,
      },
      { transaction },
    );
    await request.update({ status: "declined" }, { transaction });
  });

  const sender = await senderOf(request);
  if (sender?.status === "active") {
    sendQuietly(ctx.company, sender.email, "signingDeclined", {
      first_name: sender.first_name,
      name: signer.name,
      title: request.title,
      reason_html: paragraph(why),
      button: { label: "See the document", url: trackUrl(request.id) },
    });
  }
  return request.reload();
}

async function cancelRequest(ctx, request, reason) {
  if (request.status !== "sent") throw new Error("Only documents still out for signing can be cancelled");
  const why = blank(reason) ? null : `${reason}`.trim().substring(0, 2000);
  const asked = await SigningSigner.findAll({ where: { request_id: request.id, status: ["pending", "completed"] } });
  await request.update({ status: "cancelled", cancelled_at: new Date(), cancel_reason: why });
  for (const s of asked) {
    if (!s.email || (s.user_id && Number(s.user_id) === Number(ctx.user.id))) continue;
    sendQuietly(ctx.company, s.email, "signingCancelled", {
      first_name: firstName(s),
      title: request.title,
      reason_html: paragraph(why),
    });
  }
  return request.reload();
}

/**
 * Reminds everyone whose turn it is. Returns how many were emailed.
 */
async function remindSigners(ctx, request) {
  if (request.status !== "sent") throw new Error("Only documents still out for signing can be reminded");
  const pending = await SigningSigner.findAll({ where: { request_id: request.id, status: "pending" } });
  const sender = await senderOf(request);
  await askSigners(ctx.company, request, pending, { reminder: true, sender: sender?.fullName() });
  const now = new Date();
  for (const s of pending) await s.update({ reminded_at: now });
  return pending.length;
}

/**
 * Gives a signer's part to someone else (they left, or are away), before
 * they've finished it: `to` is { user_id } or { outside: { name, email } }.
 * Their old link (if they were outside the company) stops working. If it's
 * their turn, the new person is asked now.
 */
async function reassignSigner(ctx, request, signer, to = {}) {
  if (request.status !== "sent") throw new Error("Only documents still out for signing can be changed");
  if (!["waiting", "pending"].includes(signer.status)) throw new Error("This part has already been finished");
  const others = await SigningSigner.findAll({ where: { request_id: request.id, id: { [Op.ne]: signer.id } } });

  let person;
  if (to.outside) {
    const [p] = checkOutside([to.outside], { label: signer.role_label });
    if (!p) throw fail("outside", "Add their name and email");
    if (signer.outside && signer.email === p.email) throw fail("outside", `${p.name} already fills in this part`);
    await checkNotMembers([p.email], "outside");
    const clash = others.find((o) => o.outside && o.email === p.email);
    if (clash) throw fail("outside", `${p.name} already fills in ${clash.role_label}`);
    person = { user_id: null, name: p.name, email: p.email, outside: true };
  } else {
    const user = blank(to.user_id) ? null : await User.findByPk(to.user_id);
    if (!user) throw fail("user_id", "Choose someone");
    if (user.status !== "active" || user.signs_in === false) throw fail("user_id", `${user.fullName()} can't sign in yet`);
    if (user.id === signer.user_id) throw fail("user_id", `${user.fullName()} already fills in this part`);
    const clash = others.find((o) => Number(o.user_id) === Number(user.id));
    if (clash) throw fail("user_id", `${user.fullName()} already fills in ${clash.role_label}`);
    person = { user_id: user.id, name: user.fullName(), email: user.email, outside: false };
  }

  await signer.update({
    ...person,
    link_version: signer.link_version + 1,
    link_expires_at: null,
    code_hash: null,
    code_sent_at: null,
    code_expires_at: null,
    code_attempts: 0,
    verified_at: null,
    viewed_at: null,
    ip: null,
    user_agent: null,
    reminders_sent: 0,
    reminded_at: null,
    notified_at: signer.status === "pending" ? new Date() : null,
  });
  if (signer.status === "pending") {
    const sender = await senderOf(request);
    await askSigners(ctx.company, request, [signer], { sender: sender?.fullName() });
  }
  return signer;
}

// ---------------------------------------------------------------------------
// Finishing
// ---------------------------------------------------------------------------

const completedName = (file) => `${file.original_name.replace(/\.pdf$/i, "")} (signed).pdf`.substring(0, 255);

/**
 * Builds the finished PDF once everyone has done their part, files a copy
 * in each employee's personal documents and tells everyone. Safe to call
 * again (the tracker can retry if building the PDF failed).
 */
async function finishIfDone(company, requestId) {
  const request = await SigningRequest.findByPk(requestId, { include: [{ association: "file" }] });
  if (!request || request.status !== "sent" || request.completed_file_id) return request;
  const signers = await SigningSigner.findAll({ where: { request_id: request.id }, order: [["sign_order", "ASC"], ["id", "ASC"]] });
  if (!signers.length || signers.some((s) => s.status !== "completed")) return request;

  const fields = await SigningField.findAll({ where: { request_id: request.id }, order: [["position", "ASC"], ["id", "ASC"]] });
  const original = await readFile(request.file);
  const completedAt = new Date();
  const methodLabel = { draw: "drawn", type: "typed" };
  const record = signers.map((s) => ({
    ...s.get({ plain: true }),
    methods: [...new Set(fields.filter((f) => f.role_key === s.role_key && f.signature_method).map((f) => methodLabel[f.signature_method]))],
  }));
  const { buffer, sha256: hash } = await buildCompletedPdf(
    original,
    { ...request.get({ plain: true }), completed_at: completedAt, file_name: request.file.original_name, company_name: company.name },
    fields,
    record,
    company.timezone || "Africa/Accra",
  );
  const name = completedName(request.file);
  const file = await storePdf(buffer, { area: "signing", ownerType: "company", name, uploadedBy: request.created_by });

  const done = await sequelize
    .transaction(async (transaction) => {
      const locked = await SigningRequest.findByPk(request.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (locked.status !== "sent" || locked.completed_file_id) return false;
      await locked.update(
        { status: "completed", completed_at: completedAt, completed_file_id: file.id, completed_sha256: hash },
        { transaction },
      );
      return true;
    })
    .catch(async (e) => {
      await deleteFile(file);
      throw e;
    });
  if (!done) {
    await deleteFile(file);
    return request.reload();
  }
  await request.reload();

  await fileForEmployees(request, signers, buffer, name);
  await require("./onboarding")
    .documentCompleted(company, request)
    .catch((e) => console.error(`Signing request ${request.id}: onboarding task not ticked`, e));

  const downloadUntil = outsideLinks.linkUntil(completedAt);
  for (const s of signers) {
    if (!s.email) continue;
    if (s.outside) await s.update({ link_expires_at: downloadUntil });
    sendQuietly(company, s.email, s.outside ? "signingCompletedOutside" : "signingCompleted", {
      first_name: firstName(s),
      title: request.title,
      until: moment(downloadUntil).format("D MMMM YYYY"),
      button: s.outside
        ? { label: "Download the signed copy", url: outsideLinks.linkUrl(s) }
        : { label: "See the signed copy", url: signUrl(request.id) },
    });
  }
  await tellSenderDone(company, request, signers);
  return request;
}

// A copy of the finished PDF in each employee's personal documents, in the
// category chosen when it was sent
async function fileForEmployees(request, signers, buffer, name) {
  const employeeRoles = request.roles.filter((r) => r.kind === "employee").map((r) => r.key);
  const date = moment(request.completed_at).format("D MMM YYYY");
  for (const s of signers.filter((x) => x.user_id && employeeRoles.includes(x.role_key))) {
    try {
      const file = await storePdf(buffer, { area: "document", ownerType: "user", ownerId: s.user_id, name, uploadedBy: request.created_by });
      await PersonalDocument.create({
        user_id: s.user_id,
        category_id: request.category_id,
        title: request.title.substring(0, 150),
        notes: `Signed in StaFlow, completed ${date}.`,
        file_id: file.id,
        uploaded_by: request.created_by,
      });
    } catch (e) {
      console.error(`Signing request ${request.id}: couldn't file a copy for user ${s.user_id}`, e);
    }
  }
}

// Tells whoever sent it, unless they signed it themselves (they already got
// the completed email). Copies sent together: once, when the last finishes.
async function tellSenderDone(company, request, signers) {
  const sender = await senderOf(request);
  if (!sender || sender.status !== "active") return;
  if (request.batch_id) {
    const open = await SigningRequest.count({ where: { batch_id: request.batch_id, status: "sent" } });
    if (open) return;
    const total = await SigningRequest.count({ where: { batch_id: request.batch_id } });
    const completed = await SigningRequest.count({ where: { batch_id: request.batch_id, status: "completed" } });
    sendQuietly(company, sender.email, "signingBatchDone", {
      first_name: sender.first_name,
      title: request.title,
      summary: `${completed} of ${total} copies were completed${completed < total ? "; the rest were declined or cancelled" : ""}.`,
      button: { label: "See them", url: webUrl(`/documents/signing?batch=${request.batch_id}`) },
    });
    return;
  }
  if (signers.some((s) => Number(s.user_id) === Number(sender.id))) return;
  sendQuietly(company, sender.email, "signingSenderDone", {
    first_name: sender.first_name,
    title: request.title,
    button: { label: "See the signed copy", url: trackUrl(request.id) },
  });
}

// ---------------------------------------------------------------------------
// Deleting and the daily reminders
// ---------------------------------------------------------------------------

// Drafts and templates only: what was sent is kept as a record
async function deleteSetup(request) {
  if (!["draft", "template"].includes(request.status)) throw new Error("Only drafts and templates can be deleted");
  const fileId = request.file_id;
  await sequelize.transaction(async (transaction) => {
    await SigningField.destroy({ where: { request_id: request.id }, transaction });
    await request.destroy({ transaction });
  });
  await releaseFile(fileId);
}

/**
 * Daily, for one company: reminds people who were asked 3 or 7 days ago
 * and still haven't finished. Returns how many were reminded.
 */
async function autoReminders(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await Company.findByPk(companyId);
    const pending = await SigningSigner.findAll({
      where: { status: "pending", notified_at: { [Op.ne]: null }, reminders_sent: { [Op.lt]: REMINDER_DAYS.length } },
      include: [{ association: "request", where: { status: "sent" } }],
    });
    let count = 0;
    for (const s of pending) {
      const askedOn = dateIn(company, s.notified_at);
      const days = moment(today).diff(moment(askedOn), "days");
      const due = REMINDER_DAYS.filter((d) => days >= d).length;
      if (due <= s.reminders_sent) continue;
      const sender = await senderOf(s.request);
      await askSigners(company, s.request, [s], { reminder: true, sender: sender?.fullName() });
      await s.update({ reminders_sent: due, reminded_at: new Date() });
      count += 1;
    }
    return count;
  });
}

module.exports = {
  askSigners,
  FIELD_TYPES,
  SIGNATURE_TYPES,
  ROLE_KINDS,
  SIGNING_ORDERS,
  FIELD_LABELS,
  MAX_ROLES,
  MAX_RECIPIENTS,
  REMINDER_DAYS,
  readFile,
  createDraft,
  copySetup,
  checkRoles,
  checkFields,
  checkSettings,
  readinessProblems,
  recipientRole,
  sendRequest,
  autoSendProblem,
  sendFromTemplate,
  openFor,
  markViewed,
  submitValues,
  saveSignature,
  declineRequest,
  cancelRequest,
  remindSigners,
  reassignSigner,
  finishIfDone,
  deleteSetup,
  autoReminders,
  statusMessage,
};

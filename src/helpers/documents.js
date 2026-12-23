const moment = require("moment");
const { Op } = require("sequelize");
const { sequelize, models } = require("../../database/models");
const { asPage } = require("./peoplePage");

const {
  CompanyDocument,
  CompanyDocumentDepartment,
  DocumentAcknowledgement,
  DocumentCategory,
  Department,
  DepartmentMember,
  File,
  User,
} = models;

// Documents: company documents (shared with everyone or chosen departments,
// some must be read and confirmed) and personal documents (on a person's
// profile, grouped in categories, some HR only).

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const text = (v) => (blank(v) ? null : `${v}`.trim());
const isDate = (v) => moment(`${v ?? ""}`, "YYYY-MM-DD", true).isValid();

// Today's date where the company is
const todayIn = (company) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: company?.timezone || "Africa/Accra" }).format(new Date());

// 👉 Departments: a document shared with a department reaches its
// sub-departments too

async function departmentTree() {
  const rows = await Department.findAll({ attributes: ["id", "parent_id"] });
  const children = new Map();
  const parent = new Map();
  for (const d of rows) {
    parent.set(d.id, d.parent_id);
    if (d.parent_id) children.set(d.parent_id, [...(children.get(d.parent_id) ?? []), d.id]);
  }
  return { children, parent };
}

// These departments and every one below them
async function withSubDepartments(ids) {
  const { children } = await departmentTree();
  const out = new Set();
  const stack = ids.map(Number);
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return [...out];
}

// The departments someone is in, and every one above those
async function departmentsAbove(userId) {
  const memberships = await DepartmentMember.findAll({ where: { user_id: userId }, attributes: ["department_id"] });
  const { parent } = await departmentTree();
  const out = new Set();
  for (const m of memberships) {
    let id = m.department_id;
    while (id && !out.has(id)) {
      out.add(id);
      id = parent.get(id) ?? null;
    }
  }
  return [...out];
}

// 👉 Company documents: who sees them

// A where clause for the company documents someone can see
async function visibleWhere(ctx) {
  if (ctx.can("documents.manage")) return {};
  const mine = await departmentsAbove(ctx.user.id);
  if (!mine.length) return { shared_with: "everyone" };
  const shared = await CompanyDocumentDepartment.findAll({ where: { department_id: mine }, attributes: ["document_id"] });
  return {
    [Op.or]: [{ shared_with: "everyone" }, { id: [...new Set(shared.map((s) => s.document_id))] }],
  };
}

async function canSee(ctx, doc) {
  if (ctx.can("documents.manage") || doc.shared_with === "everyone") return true;
  const mine = await departmentsAbove(ctx.user.id);
  if (!mine.length) return false;
  return (await CompanyDocumentDepartment.count({ where: { document_id: doc.id, department_id: mine } })) > 0;
}

async function findVisible(ctx, id) {
  const doc = await CompanyDocument.findByPk(id);
  if (!doc || !(await canSee(ctx, doc))) throw new Error("Document not found");
  return doc;
}

// The active people a document is shared with (who must read it)
async function audienceOf(doc) {
  if (doc.shared_with === "everyone") {
    return User.findAll({ where: { status: "active" }, order: [["first_name", "ASC"], ["last_name", "ASC"]] });
  }
  const chosen = await CompanyDocumentDepartment.findAll({ where: { document_id: doc.id }, attributes: ["department_id"] });
  const ids = await withSubDepartments(chosen.map((c) => c.department_id));
  if (!ids.length) return [];
  const members = await DepartmentMember.findAll({ where: { department_id: ids }, attributes: ["user_id"] });
  return User.findAll({
    where: { id: [...new Set(members.map((m) => m.user_id))], status: "active" },
    order: [["first_name", "ASC"], ["last_name", "ASC"]],
  });
}

// When someone confirmed the version that must be read: { userId: Date }
async function confirmations(doc) {
  const rows = await DocumentAcknowledgement.findAll({
    where: { document_id: doc.id, version: { [Op.gte]: doc.ack_version } },
    order: [["createdAt", "ASC"]],
  });
  const out = new Map();
  for (const r of rows) if (!out.has(r.user_id)) out.set(r.user_id, r.createdAt);
  return out;
}

// Everyone it's shared with, and whether they've confirmed:
// [{ user, confirmed_at }]
async function readStatus(doc) {
  const [people, confirmed] = await Promise.all([audienceOf(doc), confirmations(doc)]);
  return asPage(people).map((user) => ({ user, confirmed_at: confirmed.get(user.id) ?? null }));
}

// Whoever adds a must-read document, switches it on, or uploads a version
// everyone must read again has read it: they aren't asked
const confirmFor = (userId, doc, options = {}) =>
  DocumentAcknowledgement.findOrCreate({ where: { document_id: doc.id, user_id: userId, version: doc.version }, ...options });

// Must-read documents someone can see and hasn't confirmed yet
async function waitingToBeRead(ctx) {
  const docs = await CompanyDocument.findAll({
    where: { must_read: true, ...(await visibleWhere(ctx)) },
    order: [["updatedAt", "DESC"]],
  });
  if (!docs.length) return [];
  // Managers see every document; only the ones shared with them count
  const shared = ctx.can("documents.manage") ? await sharedWith(ctx.user.id, docs) : docs;
  const acks = await DocumentAcknowledgement.findAll({ where: { user_id: ctx.user.id, document_id: shared.map((d) => d.id) } });
  return shared.filter((d) => !acks.some((a) => a.document_id === d.id && a.version >= d.ack_version));
}

// The documents in this list that are shared with this person
async function sharedWith(userId, docs) {
  const mine = await departmentsAbove(userId);
  const rows = mine.length
    ? await CompanyDocumentDepartment.findAll({ where: { document_id: docs.map((d) => d.id), department_id: mine } })
    : [];
  return docs.filter((d) => d.shared_with === "everyone" || rows.some((r) => r.document_id === d.id));
}

// Is this document shared with this person (so they're asked to read it)?
async function isSharedWith(userId, doc) {
  return (await sharedWith(userId, [doc])).length > 0;
}

// 👉 Personal documents: who sees and changes them

const isSelf = (ctx, userId) => Number(userId) === Number(ctx.user.id);

// HR (documents.people) sees all; the person sees theirs, except HR-only
const canSeePersonal = (ctx, doc, category) =>
  ctx.can("documents.people") || (isSelf(ctx, doc.user_id) && !category?.hr_only);

// HR, or the person for documents they added themselves (while the
// category still lets them)
const canEditPersonal = (ctx, doc, category) =>
  ctx.can("documents.people") ||
  (isSelf(ctx, doc.user_id) && Number(doc.uploaded_by) === Number(ctx.user.id) && !!category?.employee_upload && !category?.hr_only);

// The categories someone can add to for this person
async function uploadCategories(ctx, userId) {
  const all = await DocumentCategory.findAll({ order: [["position", "ASC"], ["name", "ASC"]] });
  if (ctx.can("documents.people")) return all;
  if (!isSelf(ctx, userId)) return [];
  return all.filter((c) => c.employee_upload && !c.hr_only);
}

// 👉 Files

// A file uploaded for this area, ready, and not used by another document
async function checkFile(fileId, { area, ownerId = null }) {
  const file = blank(fileId) ? null : await File.findByPk(fileId);
  const owned = area === "company_document" ? file?.owner_type === "company" : Number(file?.owner_id) === Number(ownerId);
  if (!file || file.area !== area || file.status !== "ready" || !owned) return null;
  const [inCompany, inVersions, inPersonal] = await Promise.all([
    CompanyDocument.count({ where: { file_id: file.id } }),
    models.CompanyDocumentVersion.count({ where: { file_id: file.id } }),
    models.PersonalDocument.count({ where: { file_id: file.id } }),
  ]);
  return inCompany + inVersions + inPersonal ? null : file;
}

// Bytes this company keeps in storage, by kind of file
async function storageUsed() {
  const rows = await File.findAll({
    where: { status: "ready" },
    attributes: ["area", [sequelize.fn("SUM", sequelize.col("size")), "bytes"], [sequelize.fn("COUNT", sequelize.col("id")), "files"]],
    group: ["area"],
    raw: true,
  });
  return rows.map((r) => ({ area: r.area, bytes: Number(r.bytes), files: Number(r.files) }));
}

// 👉 Checking what's sent

const RequestError = () => require("../utils/RequestError");

/**
 * Checks a new or changed company document: only the fields sent (all
 * needed ones on create). Returns { values, departmentIds, file }.
 */
async function checkCompanyDocument(input, doc = null) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  if (!doc || input.title !== undefined) {
    values.title = text(input.title);
    if (!values.title) fail("title", "Title is required");
    else if (values.title.length > 150) fail("title", "Use 150 characters or fewer");
  }
  if (input.description !== undefined) {
    values.description = text(input.description);
    if (values.description && values.description.length > 1000) fail("description", "Use 1000 characters or fewer");
  }
  if (input.folder_id !== undefined) {
    values.folder_id = blank(input.folder_id) ? null : Number(input.folder_id);
    if (values.folder_id && !(await models.DocumentFolder.findByPk(values.folder_id))) fail("folder_id", "Choose a folder");
  }
  let file = null;
  if (!doc) {
    file = await checkFile(input.file_id, { area: "company_document" });
    if (!file) fail("file_id", "Upload the file again");
  }
  if (!doc || input.shared_with !== undefined) {
    values.shared_with = input.shared_with ?? "everyone";
    if (!["everyone", "departments"].includes(values.shared_with)) fail("shared_with", "Choose who it's shared with");
  }
  if (input.must_read !== undefined && input.must_read !== null) values.must_read = !!input.must_read;

  // Departments: needed when it's shared with departments
  const sharedWith = values.shared_with ?? doc?.shared_with;
  let departmentIds = null;
  if (input.department_ids !== undefined || values.shared_with !== undefined) {
    departmentIds = [...new Set((input.department_ids ?? []).map(Number))];
    if (sharedWith === "departments") {
      if (!departmentIds.length && input.department_ids === undefined && doc) {
        departmentIds = null; // keep the ones it has
      } else if (!departmentIds.length) {
        fail("department_ids", "Choose at least one department");
      } else if ((await Department.count({ where: { id: departmentIds } })) !== departmentIds.length) {
        fail("department_ids", "Choose departments from the list");
      }
    } else {
      departmentIds = [];
    }
  }
  if (errors.length) throw new (RequestError())(errors);
  return { values, departmentIds, file };
}

/**
 * Checks a new or changed personal document. Returns { values, file,
 * category }. `userId`: whose it is.
 */
async function checkPersonalDocument(ctx, input, { doc = null, userId }) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  if (!doc || input.title !== undefined) {
    values.title = text(input.title);
    if (!values.title) fail("title", "Title is required");
    else if (values.title.length > 150) fail("title", "Use 150 characters or fewer");
  }
  if (input.notes !== undefined) {
    values.notes = text(input.notes);
    if (values.notes && values.notes.length > 1000) fail("notes", "Use 1000 characters or fewer");
  }
  if (input.expires_on !== undefined) {
    values.expires_on = text(input.expires_on);
    if (values.expires_on && !isDate(values.expires_on)) fail("expires_on", "Choose a date");
  }

  // The category: one they can add to
  let category = doc?.category_id ? await DocumentCategory.findByPk(doc.category_id) : null;
  if (!doc || input.category_id !== undefined) {
    const id = blank(input.category_id) ? null : Number(input.category_id);
    const allowed = await uploadCategories(ctx, userId);
    category = id ? allowed.find((c) => c.id === id) ?? null : null;
    if (id && !category) fail("category_id", "Choose a category from the list");
    else if (!id && !ctx.can("documents.people")) fail("category_id", "Choose a category");
    values.category_id = category?.id ?? null;
  }

  let file = null;
  if (!doc) {
    file = await checkFile(input.file_id, { area: "document", ownerId: userId });
    if (!file) fail("file_id", "Upload the file again");
  }
  if (errors.length) throw new (RequestError())(errors);
  return { values, file, category };
}

// 👉 Emails

const email = () => require("./email");

// Sends in the background, so a failed email never fails the change
function notify(fn, ...args) {
  Promise.resolve()
    .then(() => fn(...args))
    .catch((e) => console.error(`Documents email failed (${fn.name})`, e.message));
}

// Everyone with documents.people whose account is on
async function documentsHr() {
  const users = await User.findAll({ where: { status: "active" } });
  const out = [];
  for (const u of users) if ((await u.permissions()).includes("documents.people")) out.push(u);
  return out;
}

/**
 * Asks people to read a must-read document. `who`: users, or null for
 * everyone it's shared with who hasn't confirmed. Skips `skipId` (whoever
 * did it). Returns how many were emailed.
 */
async function askToRead(company, doc, { who = null, skipId = null, reminder = false } = {}) {
  let people = who;
  if (!people) people = (await readStatus(doc)).filter((s) => !s.confirmed_at).map((s) => s.user);
  people = people.filter((u) => Number(u.id) !== Number(skipId));
  // (without its name: it shows on locked screens)
  await require("./push").push(people.map((u) => u.id), "reading", {
    title: reminder ? "Still to read" : "Document to read",
    body: "There's a document for you to read and confirm",
    url: `/documents?open=${doc.id}`,
  });
  for (const u of people) {
    await email().sendEmail(company, u.email, reminder ? "documentReadReminder" : "documentMustRead", {
      first_name: u.first_name,
      title: doc.title,
      description_html: doc.description ? `<p>${email().escapeHtml(doc.description)}</p>` : "",
      button: { label: "Read and confirm", url: email().webUrl(`/documents?open=${doc.id}`) },
    });
  }
  return people.length;
}

module.exports = {
  text,
  blank,
  isDate,
  todayIn,
  withSubDepartments,
  departmentsAbove,
  visibleWhere,
  canSee,
  findVisible,
  audienceOf,
  readStatus,
  confirmFor,
  waitingToBeRead,
  isSharedWith,
  canSeePersonal,
  canEditPersonal,
  uploadCategories,
  checkFile,
  checkCompanyDocument,
  checkPersonalDocument,
  storageUsed,
  notify,
  documentsHr,
  askToRead,
};

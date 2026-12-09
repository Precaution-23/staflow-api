const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");
const jobs = require("../src/jobs/documents");

let api;
let acme;
let bolt;
let sales;
let north;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner, then Kofi (Sales), Efua (North, under Sales), Yaw (no
// department)
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const emailOf = (i) => acme.staff[i].user.email;

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(100)]);
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const REQUEST = `mutation ($area: String!, $name: String!, $type: String!, $size: Int!, $owner: ID) {
  requestUpload(area: $area, file_name: $name, file_type: $type, size: $size, owner_id: $owner) { file { id } url method headers } }`;
const COMPLETE = `mutation ($id: ID!) { completeUpload(file_id: $id) { id status } }`;

// Uploads a file; returns its id (or the errors)
async function upload(token, { area = "company_document", bytes = PDF, type = "application/pdf", name = "handbook.pdf", owner } = {}) {
  const t = await api.gql(REQUEST, { area, name, type, size: bytes.length, owner }, token);
  if (t.errors) return { errors: t.errors };
  const ticket = t.data.requestUpload;
  await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: bytes });
  const done = await api.gql(COMPLETE, { id: ticket.file.id }, token);
  if (done.errors) return { errors: done.errors };
  return { id: done.data.completeUpload.id };
}

const DOC_FIELDS = `id title version shared_with must_read ack_version file_name url needs_my_confirmation my_confirmed_at
  read_summary { total confirmed } departments { id } folder { id }`;
const CREATE = `mutation ($i: CompanyDocumentInput!) { createCompanyDocument(input: $i) { ${DOC_FIELDS} } }`;
const LIST = `query ($f: ID) { companyDocuments(folder_id: $f) { id title } }`;
const PERSONAL = `query ($u: ID) { personalDocuments(user_id: $u) {
  can_upload upload_categories { id name } documents { id title expiry can_edit category { name } } time_off { id } } }`;
const ADD_PERSONAL = `mutation ($i: PersonalDocumentInput!) { createPersonalDocument(input: $i) { id title can_edit expires_on } }`;
const CATEGORY = `mutation ($i: DocumentCategoryInput!) { createDocumentCategory(input: $i) { id name hr_only employee_upload } }`;

async function companyDoc(input = {}, token = owner()) {
  const file = await upload(token);
  return api.gql(CREATE, { i: { title: "Handbook", file_id: file.id, ...input } }, token);
}

const titles = (data) => data.companyDocuments.map((d) => d.title).sort();
const mailsTo = (to, key) => outbox.filter((m) => m.to === to && m.key === key);
const settle = () => new Promise((r) => setTimeout(r, 150));

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  bolt = await companyWithStaff(api, { name: "Bolt", staff: 1 });
  sales = ok(await api.gql(`mutation { createDepartment(name: "Sales") { id } }`, {}, owner())).createDepartment;
  north = ok(
    await api.gql(`mutation ($p: ID) { createDepartment(name: "North", parent_id: $p) { id } }`, { p: sales.id }, owner()),
  ).createDepartment;
  const add = `mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`;
  ok(await api.gql(add, { d: sales.id, u: [idOf(0)] }, owner()));
  ok(await api.gql(add, { d: north.id, u: [idOf(1)] }, owner()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("a company starts with no folders or categories", async () => {
  const data = ok(await api.gql(`{ documentFolders { id } documentCategories { id } }`, {}, owner()));
  assert.deepEqual(data, { documentFolders: [], documentCategories: [] });
});

test("folders: managers add, rename and order them; names are unique; deleting keeps the documents", async () => {
  assert.match(err(await api.gql(`mutation { createDocumentFolder(name: "Policies") { id } }`, {}, as(0))), /permission|can't/i);
  const policies = ok(await api.gql(`mutation { createDocumentFolder(name: "Policies") { id } }`, {}, owner())).createDocumentFolder;
  const forms = ok(await api.gql(`mutation { createDocumentFolder(name: "Forms") { id } }`, {}, owner())).createDocumentFolder;
  assert.match(err(await api.gql(`mutation { createDocumentFolder(name: "policies") { id } }`, {}, owner())), /already/);
  const order = ok(
    await api.gql(`mutation ($ids: [ID!]!) { reorderDocumentFolders(ids: $ids) { id } }`, { ids: [forms.id, policies.id] }, owner()),
  ).reorderDocumentFolders;
  assert.deepEqual(order.map((f) => f.id), [forms.id, policies.id]);

  const doc = ok(await companyDoc({ title: "Leave form", folder_id: forms.id })).createCompanyDocument;
  assert.equal(doc.folder.id, forms.id);
  assert.deepEqual(titles(ok(await api.gql(LIST, { f: forms.id }, as(2)))), ["Leave form"]);
  ok(await api.gql(`mutation ($id: ID!) { deleteDocumentFolder(id: $id) { id } }`, { id: forms.id }, owner()));
  const after = ok(await api.gql(`query ($id: ID!) { companyDocument(id: $id) { folder { id } } }`, { id: doc.id }, owner()));
  assert.equal(after.companyDocument.folder, null);
});

test("Excel and PowerPoint files upload; a renamed file doesn't", async () => {
  assert.ok((await upload(owner(), { bytes: ZIP, type: XLSX, name: "budget.xlsx" })).id);
  assert.ok((await upload(owner(), { bytes: ZIP, type: PPTX, name: "deck.pptx" })).id);
  const fake = await upload(owner(), { bytes: PDF, type: XLSX, name: "budget.xlsx" });
  assert.match(err(fake), /real Excel/);
});

test("a document shared with a department reaches its sub-departments only", async () => {
  ok(await companyDoc({ title: "Sales playbook", shared_with: "departments", department_ids: [sales.id] }));
  ok(await companyDoc({ title: "North targets", shared_with: "departments", department_ids: [north.id] }));
  assert.match(err(await companyDoc({ title: "Nobody", shared_with: "departments", department_ids: [] })), /at least one/);

  const seen = async (i) => titles(ok(await api.gql(LIST, {}, as(i)))).filter((t) => ["Sales playbook", "North targets"].includes(t));
  assert.deepEqual(await seen(0), ["Sales playbook"]);
  assert.deepEqual(await seen(1), ["North targets", "Sales playbook"]);
  assert.deepEqual(await seen(2), []);
  // Managers see everything
  assert.equal(titles(ok(await api.gql(LIST, {}, owner()))).filter((t) => t === "North targets").length, 1);
  // And can't be reached from another company
  const id = ok(await api.gql(`{ companyDocuments { id title } }`, {}, owner())).companyDocuments.find((d) => d.title === "North targets").id;
  assert.match(err(await api.gql(`query ($id: ID!) { companyDocument(id: $id) { id } }`, { id }, as(2))), /not found/);
  assert.match(err(await api.gql(`query ($id: ID!) { companyDocument(id: $id) { id } }`, { id }, bolt.owner.access_token)), /not found/);
});

test("must read: people are emailed, confirm, and HR sees who hasn't and reminds them", async () => {
  outbox.length = 0;
  const doc = ok(await companyDoc({ title: "Code of conduct", must_read: true })).createCompanyDocument;
  await settle();
  for (const i of [0, 1, 2]) assert.equal(mailsTo(emailOf(i), "documentMustRead").length, 1);
  assert.equal(mailsTo(acme.owner.user.email, "documentMustRead").length, 0, "not whoever added it");

  const count = `{ documentsToReadCount documentsToRead { id } }`;
  assert.equal(ok(await api.gql(count, {}, as(0))).documentsToReadCount, 1);
  const confirmed = ok(await api.gql(`mutation ($id: ID!) { confirmDocumentRead(id: $id) { needs_my_confirmation my_confirmed_at } }`, { id: doc.id }, as(0)));
  assert.equal(confirmed.confirmDocumentRead.needs_my_confirmation, false);
  assert.ok(confirmed.confirmDocumentRead.my_confirmed_at);
  assert.equal(ok(await api.gql(count, {}, as(0))).documentsToReadCount, 0);

  const status = ok(
    await api.gql(`query ($id: ID!) { documentReadStatus(id: $id) { user { id } confirmed_at } }`, { id: doc.id }, owner()),
  ).documentReadStatus;
  assert.equal(status.length, 4, "everyone, the owner included");
  assert.equal(status.filter((s) => s.confirmed_at).length, 2, "Kofi, and the owner who added it");
  for (const s of status.filter((x) => x.confirmed_at)) assert.match(s.confirmed_at, /^\d{4}-\d\d-\d\dT/, "an ISO date");
  assert.equal(ok(await api.gql(count, {}, owner())).documentsToReadCount, 0, "whoever adds it isn't asked to read it");
  assert.match(err(await api.gql(`query ($id: ID!) { documentReadStatus(id: $id) { user { id } } }`, { id: doc.id }, as(1))), /permission|can't/i);

  outbox.length = 0;
  const reminded = ok(await api.gql(`mutation ($id: ID!) { remindDocumentReaders(id: $id) }`, { id: doc.id }, owner())).remindDocumentReaders;
  assert.equal(reminded, 2, "Efua and Yaw, not Kofi or the owner");
  await settle();
  assert.equal(mailsTo(emailOf(0), "documentReadReminder").length, 0);
  assert.equal(mailsTo(emailOf(1), "documentReadReminder").length, 1);

  // A new version can ask everyone again
  const file = await upload(owner());
  const v2 = ok(
    await api.gql(
      `mutation ($id: ID!, $f: ID!) { uploadCompanyDocumentVersion(id: $id, file_id: $f, note: "New section", ask_again: true) { version ack_version versions { version } } }`,
      { id: doc.id, f: file.id },
      owner(),
    ),
  ).uploadCompanyDocumentVersion;
  assert.equal(v2.version, 2);
  assert.equal(v2.ack_version, 2);
  assert.deepEqual(v2.versions.map((v) => v.version), [2, 1]);
  assert.equal(ok(await api.gql(count, {}, as(0))).documentsToReadCount, 1);
  // Employees only see the current version
  const mine = ok(await api.gql(`query ($id: ID!) { companyDocument(id: $id) { versions { version } read_summary { total } } }`, { id: doc.id }, as(0)));
  assert.deepEqual(mine.companyDocument.versions.map((v) => v.version), [2]);
  assert.equal(mine.companyDocument.read_summary, null);
});

test("switching must read on, or sharing with more people, emails only the newly asked", async () => {
  const doc = ok(await companyDoc({ title: "Sales policy", shared_with: "departments", department_ids: [north.id] })).createCompanyDocument;
  outbox.length = 0;
  const UPDATE = `mutation ($id: ID!, $i: CompanyDocumentInput!) { updateCompanyDocument(id: $id, input: $i) { must_read departments { id } } }`;
  ok(await api.gql(UPDATE, { id: doc.id, i: { must_read: true } }, owner()));
  await settle();
  assert.equal(mailsTo(emailOf(1), "documentMustRead").length, 1);
  assert.equal(mailsTo(emailOf(0), "documentMustRead").length, 0);
  outbox.length = 0;
  ok(await api.gql(UPDATE, { id: doc.id, i: { department_ids: [sales.id] } }, owner()));
  await settle();
  assert.equal(mailsTo(emailOf(0), "documentMustRead").length, 1);
  assert.equal(mailsTo(emailOf(1), "documentMustRead").length, 0, "already asked");
});

test("deleting a company document removes every version's file", async () => {
  const doc = ok(await companyDoc({ title: "Old memo" })).createCompanyDocument;
  const file = await upload(owner());
  ok(await api.gql(`mutation ($id: ID!, $f: ID!) { uploadCompanyDocumentVersion(id: $id, file_id: $f) { id } }`, { id: doc.id, f: file.id }, owner()));
  assert.match(err(await api.gql(`mutation ($id: ID!) { deleteCompanyDocument(id: $id) }`, { id: doc.id }, as(0))), /permission|can't/i);
  ok(await api.gql(`mutation ($id: ID!) { deleteCompanyDocument(id: $id) }`, { id: doc.id }, owner()));
  const left = await tenancy.runAs({ companyId: Number(acme.company.id) }, () => models.File.count({ where: { id: file.id } }));
  assert.equal(left, 0);
});

test("personal documents: categories decide what people can add and see", async () => {
  // With no category that lets them, people can't add their own
  let mine = ok(await api.gql(PERSONAL, {}, as(0))).personalDocuments;
  assert.equal(mine.can_upload, false);

  const certs = ok(await api.gql(CATEGORY, { i: { name: "Certificates", employee_upload: true } }, owner())).createDocumentCategory;
  const discipline = ok(
    await api.gql(CATEGORY, { i: { name: "Disciplinary", hr_only: true, employee_upload: true } }, owner()),
  ).createDocumentCategory;
  assert.equal(discipline.employee_upload, false, "people can't add to a category they can't see");
  const contracts = ok(await api.gql(CATEGORY, { i: { name: "Contracts" } }, owner())).createDocumentCategory;

  mine = ok(await api.gql(PERSONAL, {}, as(0))).personalDocuments;
  assert.equal(mine.can_upload, true);
  assert.deepEqual(mine.upload_categories.map((c) => c.name), ["Certificates"]);

  // Kofi adds a certificate; not a contract, and not for Efua
  const cert = await upload(as(0), { area: "document" });
  const added = ok(
    await api.gql(ADD_PERSONAL, { i: { title: "First aid", category_id: certs.id, file_id: cert.id, expires_on: "2027-06-30" } }, as(0)),
  ).createPersonalDocument;
  assert.equal(added.can_edit, true);
  const other = await upload(as(0), { area: "document" });
  assert.match(err(await api.gql(ADD_PERSONAL, { i: { title: "Contract", category_id: contracts.id, file_id: other.id } }, as(0))), /from the list/);
  assert.match(err(await api.gql(ADD_PERSONAL, { i: { title: "X", user_id: idOf(1), category_id: certs.id, file_id: other.id } }, as(0))), /permission|can't/i);

  // HR adds a contract and a disciplinary letter for Kofi
  for (const [title, category] of [["Employment contract", contracts.id], ["Warning letter", discipline.id]]) {
    const f = await upload(owner(), { area: "document", owner: idOf(0) });
    ok(await api.gql(ADD_PERSONAL, { i: { title, user_id: idOf(0), category_id: category, file_id: f.id } }, owner()));
  }
  mine = ok(await api.gql(PERSONAL, {}, as(0))).personalDocuments;
  assert.deepEqual(mine.documents.map((d) => d.title).sort(), ["Employment contract", "First aid"]);
  assert.equal(mine.documents.find((d) => d.title === "Employment contract").can_edit, false, "HR's documents are HR's to change");
  const hr = ok(await api.gql(PERSONAL, { u: idOf(0) }, owner())).personalDocuments;
  assert.equal(hr.documents.length, 3);
  assert.match(err(await api.gql(PERSONAL, { u: idOf(0) }, as(1))), /can't see/);

  // Kofi can delete his own, not HR's
  const contract = mine.documents.find((d) => d.title === "Employment contract");
  assert.match(err(await api.gql(`mutation ($id: ID!) { deletePersonalDocument(id: $id) }`, { id: contract.id }, as(0))), /can't delete/);
  ok(await api.gql(`mutation ($id: ID!) { deletePersonalDocument(id: $id) }`, { id: added.id }, as(0)));
});

test("expiring documents: flagged, listed for HR, and reminded 30 and 7 days before", async () => {
  const cat = ok(await api.gql(CATEGORY, { i: { name: "Identification" } }, owner())).createDocumentCategory;
  const add = async (title, expires_on) => {
    const f = await upload(owner(), { area: "document", owner: idOf(2) });
    return ok(await api.gql(ADD_PERSONAL, { i: { title, user_id: idOf(2), category_id: cat.id, file_id: f.id, expires_on } }, owner()));
  };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date());
  const shift = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  await add("Passport", shift(-1));
  await add("Work permit", shift(20));
  await add("Driving licence", shift(200));

  const docs = ok(await api.gql(PERSONAL, { u: idOf(2) }, owner())).personalDocuments.documents;
  const expiry = Object.fromEntries(docs.map((d) => [d.title, d.expiry]));
  assert.deepEqual(expiry, { Passport: "expired", "Work permit": "soon", "Driving licence": null });
  const list = ok(await api.gql(`{ allPersonalDocuments(expiry: "expiring") { title } }`, {}, owner())).allPersonalDocuments;
  assert.deepEqual(list.map((d) => d.title), ["Passport", "Work permit"]);
  assert.match(err(await api.gql(`{ allPersonalDocuments { id } }`, {}, as(0))), /permission|can't/i);

  outbox.length = 0;
  const run = await jobs.runDaily(Number(acme.company.id), shift(-10));
  assert.equal(run.expiring.documents, 1, "the work permit, 30 days ahead");
  assert.equal(mailsTo(emailOf(2), "documentExpiring").length, 1);
  assert.equal(mailsTo(acme.owner.user.email, "documentExpiringHr").length, 1);
  assert.equal((await jobs.runDaily(Number(acme.company.id), shift(-9))).expiring.documents, 0);
});

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { PDFDocument } = require("pdf-lib");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");
const jobs = require("../src/jobs/signing");

let api;
let acme;
let bolt;
let sales;
let north;
let category;
let pdf;
let png;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner, then Kofi (Sales), Efua (North, under Sales) and Yaw,
// who leads Sales
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const emailOf = (i) => acme.staff[i].user.email;
const ownerId = () => acme.owner.user.id;
const mailsTo = (to, key) => outbox.filter((m) => m.to === to && m.key === key);
const settle = () => new Promise((r) => setTimeout(r, 200));
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);

const REQUEST = `mutation ($area: String!, $name: String!, $type: String!, $size: Int!) {
  requestUpload(area: $area, file_name: $name, file_type: $type, size: $size) { file { id } url method headers } }`;
const COMPLETE = `mutation ($id: ID!) { completeUpload(file_id: $id) { id } }`;

async function upload(token, bytes = pdf) {
  const t = await api.gql(REQUEST, { area: "signing", name: "contract.pdf", type: "application/pdf", size: bytes.length }, token);
  if (t.errors) return { errors: t.errors };
  const ticket = t.data.requestUpload;
  await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: bytes });
  const done = await api.gql(COMPLETE, { id: ticket.file.id }, token);
  return done.errors ? { errors: done.errors } : { id: done.data.completeUpload.id };
}

const REQ = `id title status pages { width height } roles { key label kind } signing_order batch_id batch_size
  fields { id role_key type label required value } signers { id role_key name status user_id }
  problems file_url completed_url completed_sha256 category_name my_signer { status role_key }`;

const create = async (token = owner(), title = "Contract") => {
  const file = await upload(token);
  return api.gql(`mutation ($f: ID!, $t: String!) { createSigningRequest(file_id: $f, title: $t) { ${REQ} } }`, { f: file.id, t: title }, token);
};

// A box for each part: a signature for every part, a date for the employee
const setup = (id, roles, extra = {}) =>
  api.gql(
    `mutation ($id: ID!, $r: [SigningRoleInput!], $f: [SigningFieldInput!], $o: String, $d: Boolean) {
      updateSigningRequest(id: $id, roles: $r, fields: $f, signing_order: $o, allow_decline: $d) { ${REQ} } }`,
    {
      id,
      r: roles,
      f: roles.flatMap((r, i) => [
        { role_key: r.key, type: "signature", page: 1, x: 0.1, y: 0.1 + i * 0.1, width: 0.3, height: 0.05 },
        ...(r.kind === "employee" ? [{ role_key: r.key, type: "date", page: 1, x: 0.5, y: 0.1, width: 0.2, height: 0.03 }] : []),
      ]),
      o: extra.order ?? "in_order",
      d: extra.decline ?? false,
    },
    owner(),
  );

const send = (id, signers, categoryId = null, token = owner()) =>
  api.gql(
    `mutation ($id: ID!, $s: [SigningSignerInput!]!, $c: ID) { sendSigningRequest(id: $id, signers: $s, category_id: $c) { ${REQ} } }`,
    { id, s: signers, c: categoryId },
    token,
  );

const open = (id, token) => api.gql(`query ($id: ID!) { signingRequest(id: $id) { ${REQ} } }`, { id }, token);

// Fills in every field of your part
async function sign(id, token, { save = false } = {}) {
  const r = ok(await open(id, token)).signingRequest;
  const mine = r.fields.filter((f) => f.role_key === r.my_signer?.role_key);
  const values = mine.map((f) => ({
    field_id: f.id,
    value: f.type === "date" ? "2026-12-09" : f.type === "signature" ? png : "x",
    signature_method: f.type === "signature" ? "draw" : null,
  }));
  return api.gql(
    `mutation ($id: ID!, $v: [SigningValueInput!]!, $s: Boolean) { submitSigningRequest(id: $id, values: $v, save_signature: $s) { ${REQ} } }`,
    { id, v: values, s: save },
    token,
  );
}

const THREE = [
  { key: "employee", label: "Employee", kind: "employee" },
  { key: "manager", label: "Manager", kind: "manager" },
  { key: "hr", label: "HR", kind: "hr" },
];
const EMPLOYEE_HR = [THREE[0], THREE[2]];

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
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: sales.id, u: idOf(2) }, owner()));
  category = ok(
    await api.gql(`mutation { createDocumentCategory(input: { name: "Contracts" }) { id } }`, {}, owner()),
  ).createDocumentCategory;

  // A one-page PDF with a fillable name box
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  doc.getForm().createTextField("employee.full_name").addToPage(page, { x: 50, y: 700, width: 200, height: 20 });
  pdf = Buffer.from(await doc.save());
  const image = await sharp({ create: { width: 40, height: 16, channels: 4, background: { r: 10, g: 10, b: 60, alpha: 1 } } })
    .png()
    .toBuffer();
  png = `data:image/png;base64,${image.toString("base64")}`;
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("only people with signing.send can start one", async () => {
  assert.match(err(await api.gql(REQUEST, { area: "signing", name: "a.pdf", type: "application/pdf", size: 10 }, as(0))), /upload/);
  const fileId = (await upload(owner())).id;
  const mutation = `mutation ($f: ID!) { createSigningRequest(file_id: $f, title: "X") { id } }`;
  assert.match(err(await api.gql(mutation, { f: fileId }, as(0))), /permission to send documents for signing/);
  assert.match(err(await api.gql(`{ signingRequests { total } }`, {}, as(0))), /permission/);
});

test("a new draft reads the pages and the PDF's own boxes", async () => {
  const r = ok(await create()).createSigningRequest;
  assert.equal(r.status, "draft");
  assert.deepEqual(r.pages, [{ width: 595, height: 842 }]);
  assert.deepEqual(r.roles, [{ key: "employee", label: "Employee", kind: "employee" }]);
  assert.equal(r.fields.length, 1);
  assert.equal(r.fields[0].type, "full_name");
  assert.equal(r.fields[0].label, "Full name");
  assert.ok(r.problems.some((p) => /order/.test(p)));
  assert.match(r.file_url, /files\/private/);
});

test("a broken PDF is refused with a readable reason, and the upload removed", async () => {
  const broken = Buffer.from("%PDF-1.4\nnot really a pdf");
  const file = await upload(owner(), broken);
  const res = await api.gql(`mutation ($f: ID!) { createSigningRequest(file_id: $f, title: "X") { id } }`, { f: file.id }, owner());
  assert.match(err(res), /couldn't be read/);
  assert.equal(await asAcme(() => models.File.count({ where: { id: file.id } })), 0);
});

test("in order: employee, then their manager, then HR; the signed copy is filed", async () => {
  const draft = ok(await create(owner(), "Employment contract")).createSigningRequest;
  ok(await setup(draft.id, THREE));
  const sent = ok(await send(draft.id, [{ role_key: "employee", user_ids: [idOf(0)] }, { role_key: "manager" }, { role_key: "hr", user_id: ownerId() }], category.id))
    .sendSigningRequest;
  assert.equal(sent.status, "sent");
  assert.deepEqual(
    sent.signers.map((s) => [s.role_key, Number(s.user_id), s.status]),
    [
      ["employee", Number(idOf(0)), "pending"],
      ["manager", Number(idOf(2)), "waiting"],
      ["hr", Number(ownerId()), "waiting"],
    ],
  );
  await settle();
  assert.equal(mailsTo(emailOf(0), "signingRequest").length, 1);
  assert.equal(mailsTo(emailOf(2), "signingRequest").length, 0);

  // Not Yaw's turn yet; Efua isn't on it at all
  assert.match(err(await open(draft.id, as(2))), /isn't your turn/);
  assert.match(err(await open(draft.id, as(1))), /wasn't sent to you/);
  assert.equal(ok(await api.gql(`{ signingToDoCount }`, {}, as(0))).signingToDoCount, 1);

  // A required field left empty
  const r = ok(await open(draft.id, as(0))).signingRequest;
  const missing = await api.gql(
    `mutation ($id: ID!, $v: [SigningValueInput!]!) { submitSigningRequest(id: $id, values: $v) { id } }`,
    { id: draft.id, v: [{ field_id: r.fields.find((f) => f.type === "date" && f.role_key === "employee").id, value: "2026-12-09" }] },
    as(0),
  );
  assert.match(err(missing), /Fill in/);

  ok(await sign(draft.id, as(0), { save: true }));
  await settle();
  assert.equal(mailsTo(emailOf(2), "signingRequest").length, 1);
  assert.equal(ok(await api.gql(`{ mySignature { signature } }`, {}, as(0))).mySignature.signature, png);

  ok(await sign(draft.id, as(2)));
  const done = ok(await sign(draft.id, owner())).submitSigningRequest;
  assert.equal(done.status, "completed");
  assert.match(done.completed_url, /files\/private/);
  assert.equal(done.completed_sha256.length, 64);

  // The signed PDF has the signing record page added
  const signed = await asAcme(async () => {
    const row = await models.SigningRequest.findByPk(draft.id, { include: [{ association: "completedFile" }] });
    return require("../src/utils/storage").read("private", row.completedFile.path);
  });
  assert.equal((await PDFDocument.load(signed)).getPageCount(), 2);

  // Filed in Kofi's personal documents, in Contracts
  const mine = ok(await api.gql(`{ personalDocuments { documents { title category { name } file_name } } }`, {}, as(0))).personalDocuments;
  assert.deepEqual(mine.documents, [{ title: "Employment contract", category: { name: "Contracts" }, file_name: "contract (signed).pdf" }]);

  await settle();
  for (const to of [emailOf(0), emailOf(2), acme.owner.user.email]) assert.equal(mailsTo(to, "signingCompleted").length, 1, to);
  // The sender signed it, so no separate "it's done" email
  assert.equal(mailsTo(acme.owner.user.email, "signingSenderDone").length, 0);
});

test("sending to departments makes a copy each, sub-departments included", async () => {
  const draft = ok(await create(owner(), "Policy")).createSigningRequest;
  ok(await setup(draft.id, EMPLOYEE_HR, { order: "any_order" }));
  const sent = ok(await send(draft.id, [{ role_key: "employee", department_ids: [sales.id] }, { role_key: "hr", user_id: ownerId() }]))
    .sendSigningRequest;
  // Kofi, Efua and Yaw (the lead) each get a copy
  assert.equal(sent.batch_size, 3);
  assert.equal(sent.batch_id, draft.id);
  const list = ok(await api.gql(`query ($b: ID) { signingRequests(batch_id: $b) { total items { signers { user_id status } } } }`, { b: draft.id }, owner()))
    .signingRequests;
  assert.equal(list.total, 3);
  const employees = list.items.map((i) => Number(i.signers[0].user_id)).sort();
  assert.deepEqual(employees, [idOf(0), idOf(1), idOf(2)].map(Number).sort());
  // Any order: everyone is asked at once
  assert.ok(list.items.every((i) => i.signers.every((s) => s.status === "pending")));
});

test("someone with no manager can't be sent a manager part left to fill itself", async () => {
  const draft = ok(await create()).createSigningRequest;
  ok(await setup(draft.id, THREE));
  // Yaw leads Sales, which has nothing above it
  const res = await send(draft.id, [{ role_key: "employee", user_ids: [idOf(2)] }, { role_key: "manager" }, { role_key: "hr", user_id: ownerId() }]);
  assert.match(err(res), /has no manager/);
  // The owner can't fill in two parts of one copy
  const twice = await send(draft.id, [{ role_key: "employee", user_ids: [idOf(0)] }, { role_key: "manager", user_id: ownerId() }, { role_key: "hr", user_id: ownerId() }]);
  assert.match(err(twice), /two parts/);
});

test("declining stops it and tells the sender", async () => {
  const draft = ok(await create(owner(), "NDA")).createSigningRequest;
  ok(await setup(draft.id, EMPLOYEE_HR, { decline: true }));
  ok(await send(draft.id, [{ role_key: "employee", user_ids: [idOf(1)] }, { role_key: "hr", user_id: ownerId() }]));
  const declined = ok(await api.gql(`mutation ($id: ID!) { declineSigningRequest(id: $id, reason: "Wrong salary") { status } }`, { id: draft.id }, as(1)));
  assert.equal(declined.declineSigningRequest.status, "declined");
  await settle();
  assert.equal(mailsTo(acme.owner.user.email, "signingDeclined").length, 1);
});

test("remind, reassign and cancel", async () => {
  const draft = ok(await create(owner(), "Handover")).createSigningRequest;
  ok(await setup(draft.id, EMPLOYEE_HR));
  const sent = ok(await send(draft.id, [{ role_key: "employee", user_ids: [idOf(0)] }, { role_key: "hr", user_id: ownerId() }])).sendSigningRequest;

  assert.equal(ok(await api.gql(`mutation ($id: ID!) { remindSigningRequest(id: $id) }`, { id: draft.id }, owner())).remindSigningRequest, 1);
  await settle();
  assert.equal(mailsTo(emailOf(0), "signingReminder").length, 1);

  // Kofi's part goes to Efua, who's asked now
  const reassign = `mutation ($s: ID!, $u: ID!) { reassignSigningSigner(signer_id: $s, user_id: $u) { name status } }`;
  const moved = ok(await api.gql(reassign, { s: sent.signers[0].id, u: idOf(1) }, owner())).reassignSigningSigner;
  assert.equal(moved.status, "pending");
  assert.match(err(await api.gql(reassign, { s: sent.signers[0].id, u: ownerId() }, owner())), /already fills in HR/);
  await settle();
  assert.equal(mailsTo(emailOf(1), "signingRequest").filter((m) => m.vars.title === "Handover").length, 1);
  assert.match(err(await open(draft.id, as(0))), /wasn't sent to you/);

  const cancelled = ok(await api.gql(`mutation ($id: ID!) { cancelSigningRequest(id: $id, reason: "Changed") { status } }`, { id: draft.id }, owner()));
  assert.equal(cancelled.cancelSigningRequest.status, "cancelled");
  await settle();
  assert.equal(mailsTo(emailOf(1), "signingCancelled").length, 1);
  assert.match(err(await sign(draft.id, as(1))), /cancelled/);
});

test("people are reminded 3 and 7 days after they were asked, once each", async () => {
  const draft = ok(await create(owner(), "Reminder test")).createSigningRequest;
  ok(await setup(draft.id, EMPLOYEE_HR));
  ok(await send(draft.id, [{ role_key: "employee", user_ids: [idOf(1)] }, { role_key: "hr", user_id: ownerId() }]));
  const ago = (days) => new Date(Date.now() - days * 86400000 - 3600000);
  const companyId = Number(acme.company.id);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date());
  const remindedFor = () => outbox.filter((m) => m.key === "signingReminder" && m.vars.title === "Reminder test").length;

  await asAcme(() => models.SigningSigner.update({ notified_at: ago(2) }, { where: { request_id: draft.id, status: "pending" } }));
  await jobs.runDaily(companyId, today);
  await settle();
  assert.equal(remindedFor(), 0);

  await asAcme(() => models.SigningSigner.update({ notified_at: ago(3) }, { where: { request_id: draft.id, status: "pending" } }));
  await jobs.runDaily(companyId, today);
  await jobs.runDaily(companyId, today);
  await settle();
  assert.equal(remindedFor(), 1);

  await asAcme(() => models.SigningSigner.update({ notified_at: ago(8) }, { where: { request_id: draft.id, status: "pending" } }));
  await jobs.runDaily(companyId, today);
  await jobs.runDaily(companyId, today);
  await settle();
  assert.equal(remindedFor(), 2);
});

test("templates: save, use, and the shared PDF is kept until nothing uses it", async () => {
  const draft = ok(await create(owner(), "Offer")).createSigningRequest;
  ok(await setup(draft.id, THREE));
  const template = ok(
    await api.gql(`mutation ($id: ID!) { saveSigningTemplate(id: $id, name: "Offer letter") { id status title fields { id } } }`, { id: draft.id }, owner()),
  ).saveSigningTemplate;
  assert.equal(template.status, "template");
  assert.equal(template.fields.length, 4);
  assert.deepEqual(ok(await api.gql(`{ signingTemplates { title } }`, {}, owner())).signingTemplates, [{ title: "Offer letter" }]);

  const used = ok(await api.gql(`mutation ($id: ID!) { useSigningTemplate(id: $id) { id status title signing_order fields { id } } }`, { id: template.id }, owner()))
    .useSigningTemplate;
  assert.deepEqual([used.status, used.title, used.signing_order, used.fields.length], ["draft", "Offer letter", "in_order", 4]);

  const fileId = await asAcme(async () => (await models.SigningRequest.findByPk(draft.id)).file_id);
  const del = `mutation ($id: ID!) { deleteSigningRequest(id: $id) }`;
  ok(await api.gql(del, { id: draft.id }, owner()));
  ok(await api.gql(del, { id: used.id }, owner()));
  assert.equal(await asAcme(() => models.File.count({ where: { id: fileId } })), 1);
  ok(await api.gql(del, { id: template.id }, owner()));
  assert.equal(await asAcme(() => models.File.count({ where: { id: fileId } })), 0);
});

test("sent documents can't be changed or deleted, and other companies can't see them", async () => {
  const draft = ok(await create(owner(), "Locked")).createSigningRequest;
  ok(await setup(draft.id, EMPLOYEE_HR));
  ok(await send(draft.id, [{ role_key: "employee", user_ids: [idOf(0)] }, { role_key: "hr", user_id: ownerId() }]));
  assert.match(err(await setup(draft.id, EMPLOYEE_HR)), /can't be changed/);
  assert.match(err(await api.gql(`mutation ($id: ID!) { deleteSigningRequest(id: $id) }`, { id: draft.id }, owner())), /Only drafts/);
  assert.match(err(await open(draft.id, bolt.owner.access_token)), /not found/);
});

// ---------------------------------------------------------------------------
// People outside the company
// ---------------------------------------------------------------------------

const OUTSIDE_HR = [
  { key: "client", label: "Client", kind: "outside" },
  { key: "hr", label: "HR", kind: "hr" },
];
const linkOf = (email, key = "signingRequestOutside") => mailsTo(email, key).at(-1).vars.button.url.split("/sign/")[1];
const codeOf = (email) => mailsTo(email, "signingCode").at(-1).vars.code;
const SUMMARY = `query ($t: String!) { outsideSigning(token: $t) { title name email_hint state company { name } } }`;
const DOC = `title status my_role_key my_status fields { id role_key type value } file_url completed_url`;
const sendCode = (t) => api.gql(`mutation ($t: String!) { sendOutsideSigningCode(token: $t) }`, { t });
const verify = (t, c) => api.gql(`mutation ($t: String!, $c: String!) { verifyOutsideSigningCode(token: $t, code: $c) }`, { t, c });
const openOutside = (t, s) => api.gql(`query ($t: String!, $s: String!) { outsideSigningDocument(token: $t, session: $s) { ${DOC} } }`, { t, s });

// Asks for a code and confirms it; returns the session
async function confirm(email, token) {
  ok(await sendCode(token));
  return ok(await verify(token, codeOf(email))).verifyOutsideSigningCode;
}

async function signOutside(token, session) {
  const doc = ok(await openOutside(token, session)).outsideSigningDocument;
  const values = doc.fields
    .filter((f) => f.role_key === doc.my_role_key)
    .map((f) => ({ field_id: f.id, value: f.type === "signature" ? png : "x", signature_method: f.type === "signature" ? "type" : null }));
  return api.gql(
    `mutation ($t: String!, $s: String!, $v: [SigningValueInput!]!) { submitOutsideSigning(token: $t, session: $s, values: $v) { ${DOC} } }`,
    { t: token, s: session, v: values },
  );
}

test("outside: a copy each, opened with an emailed code, signed without an account", async () => {
  const draft = ok(await create(owner(), "Supplier agreement")).createSigningRequest;
  ok(await setup(draft.id, OUTSIDE_HR));

  // Someone with an account here must be chosen as a person
  assert.match(
    err(await send(draft.id, [{ role_key: "client", outside: [{ name: "Kofi", email: emailOf(0).toUpperCase() }] }, { role_key: "hr", user_id: ownerId() }])),
    /has a StaFlow account here/,
  );
  assert.match(err(await send(draft.id, [{ role_key: "client", outside: [{ name: "", email: "x@out.test" }] }, { role_key: "hr", user_id: ownerId() }])), /Add a name/);

  const sent = ok(
    await send(draft.id, [
      { role_key: "client", outside: [{ name: "Abena Mensah", email: "abena@out.test" }, { name: "Kwame Osei", email: "KWAME@out.test" }] },
      { role_key: "hr", user_id: ownerId() },
    ]),
  ).sendSigningRequest;
  assert.equal(sent.batch_size, 2);
  await settle();
  assert.equal(mailsTo("abena@out.test", "signingRequestOutside").length, 1);
  assert.equal(mailsTo("kwame@out.test", "signingRequestOutside").length, 1);

  const token = linkOf("abena@out.test");
  const summary = ok(await api.gql(SUMMARY, { t: token })).outsideSigning;
  assert.deepEqual(summary, { title: "Supplier agreement", name: "Abena Mensah", email_hint: "a****@out.test", state: "open", company: { name: summary.company.name } });
  assert.match(summary.company.name, /^Acme/);

  // A made-up or altered link is turned away
  assert.match(err(await api.gql(SUMMARY, { t: "1-2-1-abc" })), /isn't valid/);
  assert.doesNotMatch(token, /\./);
  assert.match(err(await api.gql(SUMMARY, { t: token.replace(/^(\d+)-(\d+)-/, (m, c, s) => `${c}-${Number(s) + 1}-`) })), /isn't valid/);

  // Codes: one a minute; wrong ones count; five wrong and it's spent
  ok(await sendCode(token));
  assert.match(err(await sendCode(token)), /Wait a minute/);
  const code = codeOf("abena@out.test");
  const wrong = code === "000000" ? "111111" : "000000";
  assert.match(err(await verify(token, wrong)), /isn't right/);
  assert.match(err(await openOutside(token, "nonsense.session")), /confirm the code/);
  for (let i = 0; i < 4; i += 1) await verify(token, wrong);
  assert.match(err(await verify(token, code)), /Too many wrong codes/);

  // A fresh code works; the session opens only this link
  await asAcme(() => models.SigningSigner.update({ code_sent_at: new Date(Date.now() - 120000) }, { where: { email: "abena@out.test" } }));
  const session = await confirm("abena@out.test", token);
  const kwameToken = linkOf("kwame@out.test");
  assert.match(err(await openOutside(kwameToken, session)), /confirm the code/);

  const doc = ok(await openOutside(token, session)).outsideSigningDocument;
  assert.equal(doc.my_status, "pending");
  assert.ok(doc.file_url);
  assert.equal(ok(await signOutside(token, session)).submitOutsideSigning.my_status, "completed");
  assert.equal(ok(await api.gql(SUMMARY, { t: token })).outsideSigning.state, "done");

  // HR signs Abena's copy: it completes and she can download it for 30 days
  const abenaCopy = await asAcme(() => models.SigningSigner.findOne({ where: { email: "abena@out.test" } }));
  ok(await sign(abenaCopy.request_id, owner()));
  await settle();
  const completedMail = mailsTo("abena@out.test", "signingCompletedOutside");
  assert.equal(completedMail.length, 1);
  const done = ok(await openOutside(token, session)).outsideSigningDocument;
  assert.equal(done.status, "completed");
  assert.ok(done.completed_url);
  const signer = await asAcme(() => models.SigningSigner.findByPk(abenaCopy.id));
  assert.ok(signer.verified_at);
  assert.ok(signer.link_expires_at > new Date(Date.now() + 29 * 86400000));

  // Nothing filed in personal documents for her, and HR sees who confirmed
  const tracked = ok(
    await api.gql(`query ($id: ID!) { signingRequest(id: $id) { signers { outside verified_at link_expires_at email } } }`, { id: abenaCopy.request_id }, owner()),
  ).signingRequest;
  assert.equal(tracked.signers[0].outside, true);
  assert.ok(tracked.signers[0].verified_at);

  // After the download window, the link has expired
  await asAcme(() => models.SigningSigner.update({ link_expires_at: new Date(Date.now() - 1000) }, { where: { id: abenaCopy.id } }));
  assert.equal(ok(await api.gql(SUMMARY, { t: token })).outsideSigning.state, "expired");
  assert.match(err(await sendCode(token)), /expired/);
});

test("outside: reminding renews the link; reassigning ends the old one", async () => {
  const draft = ok(await create(owner(), "Consultancy")).createSigningRequest;
  ok(await setup(draft.id, OUTSIDE_HR, { decline: true }));
  const sent = ok(
    await send(draft.id, [{ role_key: "client", outside: [{ name: "Esi Boateng", email: "esi@out.test" }] }, { role_key: "hr", user_id: ownerId() }]),
  ).sendSigningRequest;
  await settle();
  const first = linkOf("esi@out.test");

  await asAcme(() => models.SigningSigner.update({ link_expires_at: new Date(Date.now() + 86400000) }, { where: { email: "esi@out.test" } }));
  ok(await api.gql(`mutation ($id: ID!) { remindSigningRequest(id: $id) }`, { id: draft.id }, owner()));
  await settle();
  assert.equal(mailsTo("esi@out.test", "signingReminderOutside").length, 1);
  const renewed = await asAcme(() => models.SigningSigner.findByPk(sent.signers[0].id));
  assert.ok(renewed.link_expires_at > new Date(Date.now() + 29 * 86400000));

  const reassign = `mutation ($s: ID!, $o: SigningOutsideInput) { reassignSigningSigner(signer_id: $s, outside: $o) { name email outside status } }`;
  assert.match(err(await api.gql(reassign, { s: sent.signers[0].id, o: { name: "Kofi", email: emailOf(0) } }, owner())), /StaFlow account/);
  const moved = ok(await api.gql(reassign, { s: sent.signers[0].id, o: { name: "Yaa Asante", email: "yaa@out.test" } }, owner())).reassignSigningSigner;
  assert.deepEqual(moved, { name: "Yaa Asante", email: "yaa@out.test", outside: true, status: "pending" });
  await settle();
  assert.match(err(await api.gql(SUMMARY, { t: first })), /isn't valid/);

  // Yaa declines through her link; HR hears about it
  const token = linkOf("yaa@out.test");
  const session = await confirm("yaa@out.test", token);
  const declined = ok(
    await api.gql(`mutation ($t: String!, $s: String!) { declineOutsideSigning(token: $t, session: $s, reason: "Not my company") { status } }`, {
      t: token,
      s: session,
    }),
  ).declineOutsideSigning;
  assert.equal(declined.status, "declined");
  await settle();
  assert.ok(mailsTo(acme.owner.user.email, "signingDeclined").some((m) => m.vars.title === "Consultancy"));
  assert.equal(ok(await api.gql(SUMMARY, { t: token })).outsideSigning.state, "declined");

  // Back to someone in the company: their own page, no link
  const draft2 = ok(await create(owner(), "Consultancy 2")).createSigningRequest;
  ok(await setup(draft2.id, OUTSIDE_HR));
  const sent2 = ok(
    await send(draft2.id, [{ role_key: "client", outside: [{ name: "Ato", email: "ato@out.test" }] }, { role_key: "hr", user_id: ownerId() }]),
  ).sendSigningRequest;
  await settle();
  const atoToken = linkOf("ato@out.test");
  const toKofi = ok(
    await api.gql(`mutation ($s: ID!, $u: ID) { reassignSigningSigner(signer_id: $s, user_id: $u) { outside user_id } }`, { s: sent2.signers[0].id, u: idOf(0) }, owner()),
  ).reassignSigningSigner;
  assert.equal(toKofi.outside, false);
  assert.match(err(await api.gql(SUMMARY, { t: atoToken })), /isn't valid/);
});

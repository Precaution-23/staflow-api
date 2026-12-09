const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, makeCompany, unique, startServer, tokenFor } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const storage = require("../src/utils/storage");
const { storeImage, sanitizeSvg } = require("../src/helpers/files");

let api;
let a;
let b;
let aStaff;

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]);

const REQUEST = `mutation ($area: String!, $name: String!, $type: String!, $size: Int!, $owner: ID) {
  requestUpload(area: $area, file_name: $name, file_type: $type, size: $size, owner_id: $owner) {
    file { id status } url method headers
  }
}`;
const COMPLETE = `mutation ($id: ID!) { completeUpload(file_id: $id) { id status size url original_name } }`;

// Request, PUT, complete: returns { ticket, put, done }
async function upload(token, bytes, { type = "application/pdf", name = "contract.pdf", owner } = {}) {
  const t = await api.gql(REQUEST, { area: "document", name, type, size: bytes.length, owner }, token);
  if (t.errors) return { errors: t.errors };
  const ticket = t.data.requestUpload;
  const put = await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: bytes });
  const done = await api.gql(COMPLETE, { id: ticket.file.id }, token);
  return { ticket, put, done };
}

before(async () => {
  await resetDb();
  api = await startServer();
  a = await makeCompany("Acme");
  b = await makeCompany("Bolt");
  aStaff = await tenancy.runAs({ companyId: a.company.id }, () =>
    models.User.create({ email: `staff-${unique()}@example.com`, first_name: "Kofi", last_name: "Mensah", status: "active" }),
  );
});

after(async () => {
  await api.close();
  await sequelize.close();
});

test("a document uploads directly, is checked, and opens through a short link", async () => {
  const { ticket, put, done } = await upload(tokenFor(aStaff), PDF);
  assert.equal(ticket.file.status, "pending");
  assert.equal(put.status, 200);
  assert.equal(done.errors, undefined, JSON.stringify(done.errors));
  assert.equal(done.data.completeUpload.status, "ready");
  const res = await fetch(done.data.completeUpload.url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PDF);
});

test("a program renamed to .pdf is refused and removed", async () => {
  const { ticket, done } = await upload(tokenFor(aStaff), EXE, { name: "payslip.pdf" });
  assert.match(done.errors[0].message, /doesn't look like a real PDF/);
  assert.equal(done.errors[0].extensions.fields[0].field, "file");
  const row = await tenancy.runAs({ companyId: a.company.id }, () => models.File.findByPk(ticket.file.id));
  assert.equal(row, null);
});

test("types and sizes outside the rules are refused before uploading", async () => {
  const exe = await api.gql(REQUEST, { area: "document", name: "x.exe", type: "application/x-msdownload", size: 10 }, tokenFor(aStaff));
  assert.match(exe.errors[0].message, /Choose a PDF, Word, Excel, PowerPoint, PNG, JPG or WebP file/);
  const big = await api.gql(REQUEST, { area: "document", name: "x.pdf", type: "application/pdf", size: 21 * 1024 * 1024 }, tokenFor(aStaff));
  assert.match(big.errors[0].message, /20 MB or smaller/);
  const image = await api.gql(REQUEST, { area: "logo", name: "x.png", type: "image/png", size: 10 }, tokenFor(a.owner));
  assert.match(image.errors[0].message, /through the API/);
});

test("the upload link only takes the declared type", async () => {
  const t = await api.gql(REQUEST, { area: "document", name: "a.pdf", type: "application/pdf", size: PDF.length }, tokenFor(aStaff));
  const put = await fetch(t.data.requestUpload.url, { method: "PUT", headers: { "Content-Type": "text/html" }, body: "<script>" });
  assert.equal(put.status, 400);
});

test("an employee can't upload for someone else; HR can", async () => {
  const own = await upload(tokenFor(aStaff), PDF, { owner: a.owner.id });
  assert.match(own.errors[0].message, /can't upload/);
  const hr = await upload(tokenFor(a.owner), PDF, { owner: aStaff.id });
  assert.equal(hr.done.data.completeUpload.status, "ready");
});

test("another company can't finish, see or upload for a company's files", async () => {
  const t = await api.gql(REQUEST, { area: "document", name: "a.pdf", type: "application/pdf", size: PDF.length }, tokenFor(aStaff));
  const other = await api.gql(COMPLETE, { id: t.data.requestUpload.file.id }, tokenFor(b.owner));
  assert.match(other.errors[0].message, /Upload not found/);
  // HR at Bolt naming an Acme person as the owner
  const cross = await upload(tokenFor(b.owner), PDF, { owner: aStaff.id });
  assert.match(cross.errors[0].message, /Person not found/);
  const seen = await tenancy.runAs({ companyId: b.company.id }, () => models.File.findAll());
  assert.ok(seen.every((f) => f.company_id === b.company.id));
});

test("expired and forged links are refused", async () => {
  const { done } = await upload(tokenFor(aStaff), PDF);
  const row = await tenancy.runAs({ companyId: a.company.id }, () => models.File.findByPk(done.data.completeUpload.id ?? 0));
  const expired = await storage.signedReadUrl(row.path, { minutes: -1 });
  assert.equal((await fetch(expired)).status, 403);
  const forged = done.data.completeUpload.url.replace(/\.([^.]+)$/, ".AAAA");
  assert.equal((await fetch(forged)).status, 403);
});

test("not signed in: no uploads", async () => {
  const res = await api.gql(REQUEST, { area: "document", name: "a.pdf", type: "application/pdf", size: 10 });
  assert.match(res.errors[0].message, /Please sign in/);
});

test("an SVG logo is cleaned of scripts and stored as a PNG", async () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80" onload="alert(1)"><script>alert(2)</script><rect width="200" height="80" fill="#e11d48"/><a href="javascript:alert(3)"><text x="10" y="50">Hi</text></a></svg>',
  );
  const clean = sanitizeSvg(svg).toString();
  assert.doesNotMatch(clean, /script|onload|javascript/i);
  const ctx = { user: a.owner, company: a.company, isOwner: true, can: () => true };
  const file = await tenancy.runAs({ companyId: a.company.id }, () =>
    storeImage(ctx, "logo", { file_name: "logo.svg", file_type: "image/svg+xml", data: svg.toString("base64") }),
  );
  assert.equal(file.content_type, "image/png");
  assert.equal(file.bucket, "public");
  const res = await fetch(storage.publicUrl(file.path));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
});

test("an icon makes a favicon too; employees can't change branding", async () => {
  const sharp = require("sharp");
  const png = await sharp({ create: { width: 600, height: 400, channels: 4, background: "#0ea5e9" } }).png().toBuffer();
  const input = { file_name: "icon.png", file_type: "image/png", data: png.toString("base64") };
  const ctx = { user: a.owner, company: a.company, isOwner: true, can: () => true };
  const icon = await tenancy.runAs({ companyId: a.company.id }, () => storeImage(ctx, "icon", input));
  const meta = await sharp(await (await fetch(storage.publicUrl(icon.path))).arrayBuffer().then(Buffer.from)).metadata();
  assert.deepEqual([meta.width, meta.height], [256, 256]);
  assert.equal(icon.favicon.area, "favicon");

  const staffCtx = { user: aStaff, company: a.company, isOwner: false, can: () => false };
  await assert.rejects(
    tenancy.runAs({ companyId: a.company.id }, () => storeImage(staffCtx, "logo", input)),
    /can't change/,
  );
  const fake = { ...input, data: EXE.toString("base64") };
  await assert.rejects(
    tenancy.runAs({ companyId: a.company.id }, () => storeImage(ctx, "logo", fake)),
    /real PNG/,
  );
});

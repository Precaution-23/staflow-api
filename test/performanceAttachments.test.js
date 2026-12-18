const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");

let api;
let acme;
let agreement;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner (HR), Kofi (leads Design), Efua (in Design) and Yaw
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const kofi = () => as(0);
const efua = () => as(1);
const yaw = () => as(2);
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

// Request, PUT, complete: the new file's id
async function upload(token, { bytes = PDF, type = "application/pdf", name = "evidence.pdf" } = {}) {
  const t = await api.gql(
    `mutation ($n: String!, $t: String!, $s: Int!) { requestUpload(area: "performance", file_name: $n, file_type: $t, size: $s) { file { id } url method headers } }`,
    { n: name, t: type, s: bytes.length },
    token,
  );
  if (t.errors) return { errors: t.errors };
  const ticket = t.data.requestUpload;
  await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: bytes });
  ok(await api.gql(`mutation ($id: ID!) { completeUpload(file_id: $id) { id } }`, { id: ticket.file.id }, token));
  return ticket.file.id;
}

const FILES = "attachments { id stage side objective_id name size url uploaded_by_name can_remove }";
const files = async (token) => ok(await api.gql(`query ($id: ID!) { performanceAgreement(id: $id) { ${FILES} } }`, { id: agreement.id }, token)).performanceAgreement.attachments;
const attach = (token, fileId, { stage = "initial", objective } = {}) =>
  api.gql(
    `mutation ($a: ID!, $s: String!, $f: ID!, $o: ID) { attachPerformanceFile(agreement_id: $a, stage: $s, file_id: $f, objective_id: $o) { id side stage objective_id name can_remove } }`,
    { a: agreement.id, s: stage, f: fileId, o: objective ?? null },
    token,
  );
const removeFile = (token, id) => api.gql(`mutation ($id: ID!) { removePerformanceFile(id: $id) }`, { id }, token);

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  const design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0), idOf(1)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));
  // Kofi writes Efua's agreement and she agrees: the mid-year review is open
  agreement = ok(
    await api.gql(
      `mutation ($i: CreatePerformanceAgreementInput!) { createPerformanceAgreement(input: $i) { id objectives { id } } }`,
      { i: { employee_id: idOf(1), period_year: 2026, objectives: [{ title: "Ship the design system", weight: 70 }, { title: "Mentor a junior", weight: 30 }] } },
      kofi(),
    ),
  ).createPerformanceAgreement;
  ok(await api.gql(`mutation ($id: ID!) { sendPerformanceAgreement(id: $id) { status } }`, { id: agreement.id }, kofi()));
  ok(await api.gql(`mutation ($id: ID!) { respondToPerformanceAgreement(id: $id, accept: true) { status } }`, { id: agreement.id }, efua()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("the person attaches evidence to their review, tagged with an objective; their manager sees it once they submit", async () => {
  const [o1, o2] = agreement.objectives.map((o) => o.id);
  const fileId = await upload(efua(), { name: "Design system – launch.pdf" });
  const att = ok(await attach(efua(), fileId, { objective: o1 })).attachPerformanceFile;
  assert.deepEqual({ ...att, id: undefined }, { id: undefined, side: "employee", stage: "initial", objective_id: o1, name: "Design system – launch.pdf", can_remove: true });

  // A file can only be used once, and only by whoever uploaded it
  assert.equal(err(await attach(efua(), fileId)), "Upload the file again");
  const kofisFile = await upload(kofi());
  assert.equal(err(await attach(efua(), kofisFile)), "Upload the file again");
  // Year-end isn't open yet; Yaw has nothing to do with it
  assert.match(err(await attach(efua(), await upload(efua()), { stage: "final" })), /year-end review opens/);
  assert.match(err(await attach(yaw(), await upload(yaw()))), /isn't yours/);

  // Re-tag it; an objective from elsewhere is refused
  const tag = (o) => api.gql(`mutation ($id: ID!, $o: ID) { tagPerformanceFile(id: $id, objective_id: $o) { objective_id } }`, { id: att.id, o }, efua());
  assert.equal(ok(await tag(o2)).tagPerformanceFile.objective_id, o2);
  assert.equal(err(await tag("999999")), "Choose one of the agreement's objectives");
  assert.equal(ok(await tag(null)).tagPerformanceFile.objective_id, null);

  // Efua and HR see it, with a working link; Kofi doesn't until she submits
  const mine = await files(efua());
  assert.equal(mine.length, 1);
  assert.equal((await fetch(mine[0].url)).status, 200);
  assert.equal((await files(owner())).length, 1);
  assert.equal((await files(kofi())).length, 0);

  // Kofi's own file shows to him (and HR), not to Efua yet
  ok(await attach(kofi(), kofisFile, { objective: o1 }));
  assert.deepEqual((await files(kofi())).map((f) => f.side), ["manager"]);
  assert.deepEqual((await files(efua())).map((f) => f.side), ["employee"]);
  assert.equal((await files(owner())).length, 2);
});

test("up to 5 files a review; PDF, Word, Excel and images only, 10 MB each", async () => {
  for (let i = (await files(efua())).length; i < 5; i++) ok(await attach(efua(), await upload(efua(), { bytes: PNG, type: "image/png", name: `screenshot ${i}.png` })));
  assert.equal(err(await attach(efua(), await upload(efua()))), "Up to 5 files a review. Remove one first.");
  const ppt = await upload(efua(), { type: "application/vnd.ms-powerpoint", name: "deck.ppt" });
  assert.match(err(ppt), /Choose a PDF, Word, Excel, PNG, JPG or WebP file/);
  const big = await api.gql(`mutation { requestUpload(area: "performance", file_name: "big.pdf", file_type: "application/pdf", size: ${11 * 1024 * 1024}) { url } }`, {}, efua());
  assert.match(err(big), /10 MB or smaller/);
  // Uploading for someone else isn't allowed
  const forKofi = await api.gql(`mutation ($o: ID) { requestUpload(area: "performance", file_name: "x.pdf", file_type: "application/pdf", size: 10, owner_id: $o) { url } }`, { o: idOf(0) }, efua());
  assert.match(err(forKofi), /can't upload/);
});

test("submitting locks the files and shows them to the other side; HR reopening unlocks them", async () => {
  for (const o of agreement.objectives) ok(await api.gql(`mutation ($id: ID!) { rateObjective(id: $id, stage: "initial", rating: 4) { id } }`, { id: o.id }, efua()));
  ok(await api.gql(`mutation ($id: ID!) { submitPerformanceReview(id: $id, stage: "initial", input: { comments: "Good half" }) { id } }`, { id: agreement.id }, efua()));

  const mine = await files(efua());
  assert.ok(mine.every((f) => !f.can_remove), "locked");
  assert.match(err(await removeFile(efua(), mine[0].id)), /files are locked. HR can reopen it/);
  assert.match(err(await attach(efua(), await upload(efua()))), /files are locked/);
  // Kofi now sees Efua's 5 and his own 1
  const seen = await files(kofi());
  assert.equal(seen.filter((f) => f.side === "employee").length, 5);
  assert.equal(seen.filter((f) => f.side === "manager").length, 1);
  assert.match(err(await removeFile(kofi(), mine[0].id)), /only change your own/);

  // HR reopens her review: she can remove one, and the file goes from storage
  ok(await api.gql(`mutation ($id: ID!) { reopenPerformanceReview(id: $id, stage: "initial", side: "employee") { id } }`, { id: agreement.id }, owner()));
  const fileRow = await asAcme(() => models.PerformanceAttachment.findByPk(mine[0].id));
  assert.equal(ok(await removeFile(efua(), mine[0].id)).removePerformanceFile, true);
  assert.equal(await asAcme(() => models.File.findByPk(fileRow.file_id)), null);
  assert.equal((await files(efua())).length, 4);
});

test("files on an improvement plan check-in; deleting an agreement deletes its files", async () => {
  const plan = ok(
    await api.gql(
      `mutation ($i: ImprovementPlanInput!) { createImprovementPlan(input: $i) { id } }`,
      { i: { employee_id: idOf(1), reason: "Deadlines slipped", start_date: "2026-11-01", end_date: "2026-12-31", goals: [{ goal: "Hit sprint deadlines" }] } },
      kofi(),
    ),
  ).createImprovementPlan;
  ok(await api.gql(`mutation ($id: ID!) { sendImprovementPlan(id: $id) { status } }`, { id: plan.id }, kofi()));
  ok(await api.gql(`mutation ($id: ID!) { acceptImprovementPlan(id: $id) { status } }`, { id: plan.id }, efua()));
  const review = (ids) =>
    api.gql(
      `mutation ($id: ID!, $f: [ID!]) { addImprovementPlanReview(id: $id, stage: "initial", notes: "First check-in", file_ids: $f) { reviews { stage attachments { name url } } } }`,
      { id: plan.id, f: ids },
      kofi(),
    );
  assert.equal(err(await review([await upload(efua())])), "Upload the file again", "only the manager's own uploads");
  const reviews = ok(await review([await upload(kofi(), { name: "Sprint report.pdf" })])).addImprovementPlanReview.reviews;
  assert.deepEqual(reviews[0].attachments.map((a) => a.name), ["Sprint report.pdf"]);
  const seen = ok(await api.gql(`query ($id: ID!) { improvementPlan(id: $id) { reviews { attachments { name url } } } }`, { id: plan.id }, efua())).improvementPlan.reviews;
  assert.equal(seen[0].attachments.length, 1, "the person sees their check-in's files");

  const before = await asAcme(() => models.PerformanceAttachment.count({ where: { agreement_id: agreement.id } }));
  assert.ok(before > 0);
  ok(await api.gql(`mutation ($id: ID!) { deletePerformanceAgreement(id: $id) }`, { id: agreement.id }, owner()));
  assert.equal(await asAcme(() => models.PerformanceAttachment.count({ where: { agreement_id: agreement.id } })), 0);
  assert.equal(await asAcme(() => models.File.count({ where: { area: "performance", owner_id: idOf(1) } })) > 0, true, "leftover uploads never attached stay until cleanup");
});

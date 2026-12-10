const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { PDFDocument } = require("pdf-lib");
const moment = require("moment");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");
const onboarding = require("../src/helpers/onboarding");

let api;
let acme;
let design;
let pdf;
let png;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const settle = () => new Promise((r) => setTimeout(r, 200));
const mailsTo = (to, key) => outbox.filter((m) => m.to === to && m.key === key);

// Acme: the owner (HR), Kofi (leads Design), Efua and Yaw
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const ownerId = () => acme.owner.user.id;
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date());
const inDays = (n) => moment(today()).add(n, "days").format("YYYY-MM-DD");

const OB = `id status start_date template_name user { id full_name status } manager { id } started_by { id } task_count done_count sees_all
  tasks { id title assignee assignee_user { id } due_date done can_tick document { id status } document_error signing_template_title }`;
const start = (input, token = owner()) =>
  api.gql(`mutation ($i: StartOnboardingInput!) { startOnboarding(input: $i) { ${OB} } }`, { i: input }, token);
const open = (id, token = owner()) => api.gql(`query ($id: ID!) { onboarding(id: $id) { ${OB} } }`, { id }, token);
const tick = (id, done, token) => api.gql(`mutation ($id: ID!, $d: Boolean!) { setOnboardingTaskDone(id: $id, done: $d) { done } }`, { id, d: done }, token);

// A signing template with an Employee and an HR part
async function signingTemplate(roles = [
  { key: "employee", label: "Employee", kind: "employee" },
  { key: "hr", label: "HR", kind: "hr" },
]) {
  const t = ok(
    await api.gql(`mutation ($a: String!, $n: String!, $t: String!, $s: Int!) {
      requestUpload(area: $a, file_name: $n, file_type: $t, size: $s) { file { id } url method headers } }`,
    { a: "signing", n: "contract.pdf", t: "application/pdf", s: pdf.length }, owner()),
  ).requestUpload;
  await fetch(t.url, { method: t.method, headers: t.headers, body: pdf });
  ok(await api.gql(`mutation ($id: ID!) { completeUpload(file_id: $id) { id } }`, { id: t.file.id }, owner()));
  const draft = ok(await api.gql(`mutation ($f: ID!) { createSigningRequest(file_id: $f, title: "Contract") { id } }`, { f: t.file.id }, owner()))
    .createSigningRequest;
  ok(
    await api.gql(
      `mutation ($id: ID!, $r: [SigningRoleInput!], $f: [SigningFieldInput!]) { updateSigningRequest(id: $id, roles: $r, fields: $f, signing_order: "in_order") { id } }`,
      { id: draft.id, r: roles, f: roles.map((r, i) => ({ role_key: r.key, type: "signature", page: 1, x: 0.1, y: 0.1 + i * 0.2, width: 0.3, height: 0.05 })) },
      owner(),
    ),
  );
  return ok(await api.gql(`mutation ($id: ID!) { saveSigningTemplate(id: $id, name: "Employment contract") { id } }`, { id: draft.id }, owner()))
    .saveSigningTemplate;
}

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));

  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  pdf = Buffer.from(await doc.save());
  const image = await sharp({ create: { width: 40, height: 16, channels: 4, background: { r: 10, g: 10, b: 60, alpha: 1 } } }).png().toBuffer();
  png = `data:image/png;base64,${image.toString("base64")}`;
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("a company starts with no checklists; only onboarding.manage sees templates", async () => {
  const templates = ok(await api.gql(`{ onboardingTemplates { name } }`, {}, owner())).onboardingTemplates;
  assert.deepEqual(templates, []);
  assert.match(err(await api.gql(`{ onboardingTemplates { id } }`, {}, as(1))), /permission/i);
});

test("templates: saved whole, checked, and documents limited to Employee, Manager and HR parts", async () => {
  const save = (input) => api.gql(`mutation ($i: OnboardingTemplateInput!) { createOnboardingTemplate(input: $i) { id name tasks { title assignee due_days } } }`, { i: input }, owner());
  assert.match(err(await save({ name: "Sales", tasks: [{ title: "", assignee: "hr" }] })), /needs a title/);
  assert.match(err(await save({ name: "Sales", tasks: [{ title: "Intro", assignee: "person" }] })), /choose who/);

  const withOther = await signingTemplate([
    { key: "employee", label: "Employee", kind: "employee" },
    { key: "witness", label: "Witness", kind: "other" },
  ]);
  assert.match(err(await save({ name: "Sales", tasks: [{ title: "Sign", assignee: "hire", signing_template_id: withOther.id }] })), /Witness part/);
  const usable = ok(await api.gql(`{ onboardingSigningTemplates { id problem } }`, {}, owner())).onboardingSigningTemplates;
  assert.ok(usable.find((t) => t.id === withOther.id).problem);

  const made = ok(
    await save({
      name: "Sales",
      tasks: [
        { title: "Meet the team", assignee: "manager", due_days: 0 },
        { title: "CRM access", assignee: "person", assignee_user_id: idOf(2), due_days: -2 },
      ],
    }),
  ).createOnboardingTemplate;
  assert.match(err(await save({ name: "SALES", tasks: [] })), /already/);
  assert.deepEqual(made.tasks.map((t) => [t.title, t.assignee, t.due_days]), [
    ["Meet the team", "manager", 0],
    ["CRM access", "person", -2],
  ]);
  const updated = ok(
    await api.gql(`mutation ($id: ID!, $i: OnboardingTemplateInput!) { updateOnboardingTemplate(id: $id, input: $i) { tasks { title } } }`, {
      id: made.id,
      i: { name: "Sales", tasks: [{ title: "CRM access", assignee: "hr", due_days: -1 }] },
    }, owner()),
  ).updateOnboardingTemplate;
  assert.deepEqual(updated.tasks, [{ title: "CRM access" }]);
  ok(await api.gql(`mutation ($id: ID!) { deleteOnboardingTemplate(id: $id) }`, { id: made.id }, owner()));
});

test("a new hire: invited (with a copy to their personal email), their contract sent by link, the task ticked when signed", async () => {
  const contract = await signingTemplate();
  const template = ok(
    await api.gql(`mutation ($i: OnboardingTemplateInput!) { createOnboardingTemplate(input: $i) { id } }`, {
      i: {
        name: "Designers",
        tasks: [
          { title: "Sign your contract", assignee: "hire", due_days: -5, signing_template_id: contract.id },
          { title: "Fill in your details", assignee: "hire", due_days: 0 },
          { title: "Plan the first week", assignee: "manager", due_days: -2 },
          { title: "Order a laptop", assignee: "person", assignee_user_id: idOf(2), due_days: -3 },
          { title: "Welcome lunch", assignee: "hr", due_days: 1 },
        ],
      },
    }, owner()),
  ).createOnboardingTemplate;

  const person = { first_name: "Abena", last_name: "Osei", email: "abena@acme.test", personal_email: "abena.home@mail.test", job_title: "Designer", department_id: design.id };
  assert.match(err(await start({ person, start_date: inDays(10), template_id: template.id }, as(1))), /permission/i);
  assert.match(err(await start({ person: { ...person, email: acme.staff[1].user.email }, start_date: inDays(10) })), /already has a StaFlow account/);

  const ob = ok(await start({ person, start_date: inDays(10), template_id: template.id })).startOnboarding;
  assert.equal(ob.user.status, "invited");
  assert.equal(ob.manager.id, idOf(0), "Design's lead manages her");
  assert.deepEqual(ob.tasks.map((t) => [t.title, t.assignee_user.id, t.due_date]), [
    ["Sign your contract", ob.user.id, inDays(5)],
    ["Fill in your details", ob.user.id, inDays(10)],
    ["Plan the first week", idOf(0), inDays(8)],
    ["Order a laptop", idOf(2), inDays(7)],
    ["Welcome lunch", ownerId(), inDays(11)],
  ]);
  assert.equal(ob.tasks[0].document.status, "sent");
  assert.equal(ob.tasks[0].document_error, null);
  await settle();

  // Invited at both addresses; her job details filled in
  assert.equal(mailsTo("abena@acme.test", "invite").length, 1);
  assert.equal(mailsTo("abena.home@mail.test", "invite").length, 1);
  const profile = await asAcme(() => models.EmployeeProfile.findOne({ where: { user_id: ob.user.id } }));
  assert.deepEqual([profile.start_date, profile.job_title, profile.personal_email], [inDays(10), "Designer", "abena.home@mail.test"]);

  // Kofi and Yaw hear about their tasks; HR (who started it) doesn't need to
  assert.equal(mailsTo(acme.staff[0].user.email, "onboardingTasks").length, 1);
  assert.equal(mailsTo(acme.staff[2].user.email, "onboardingTasks").length, 1);
  assert.equal(mailsTo(acme.owner.user.email, "onboardingTasks").length, 0);

  // One onboarding at a time
  assert.match(err(await start({ user_id: ob.user.id, start_date: inDays(10) })), /already being onboarded/);

  // Her contract goes to her personal email as a private link
  const link = mailsTo("abena.home@mail.test", "signingRequestOutside");
  assert.equal(link.length, 1);
  const token = link[0].vars.button.url.split("/sign/")[1];
  ok(await api.gql(`mutation ($t: String!) { sendOutsideSigningCode(token: $t) }`, { t: token }));
  const code = mailsTo("abena.home@mail.test", "signingCode").at(-1).vars.code;
  const session = ok(await api.gql(`mutation ($t: String!, $c: String!) { verifyOutsideSigningCode(token: $t, code: $c) }`, { t: token, c: code }))
    .verifyOutsideSigningCode;
  const doc = ok(await api.gql(`query ($t: String!, $s: String!) { outsideSigningDocument(token: $t, session: $s) { my_role_key fields { id role_key } } }`, { t: token, s: session }))
    .outsideSigningDocument;
  const values = doc.fields.filter((f) => f.role_key === doc.my_role_key).map((f) => ({ field_id: f.id, value: png, signature_method: "draw" }));
  ok(await api.gql(`mutation ($t: String!, $s: String!, $v: [SigningValueInput!]!) { submitOutsideSigning(token: $t, session: $s, values: $v) { status } }`, { t: token, s: session, v: values }));

  // HR signs their part: it completes, the task ticks, and the copy is filed for her
  const requestId = ob.tasks[0].document.id;
  const hr = ok(await api.gql(`query ($id: ID!) { signingRequest(id: $id) { fields { id role_key } my_signer { role_key } } }`, { id: requestId }, owner())).signingRequest;
  const hrValues = hr.fields.filter((f) => f.role_key === hr.my_signer.role_key).map((f) => ({ field_id: f.id, value: png, signature_method: "type" }));
  assert.equal(
    ok(await api.gql(`mutation ($id: ID!, $v: [SigningValueInput!]!) { submitSigningRequest(id: $id, values: $v) { status } }`, { id: requestId, v: hrValues }, owner()))
      .submitSigningRequest.status,
    "completed",
  );
  const after = ok(await open(ob.id)).onboarding;
  assert.equal(after.tasks[0].done, true);
  assert.equal(await asAcme(() => models.PersonalDocument.count({ where: { user_id: ob.user.id } })), 1);
});

test("who sees and ticks what; finishing every task completes it", async () => {
  const template = ok(
    await api.gql(`mutation ($i: OnboardingTemplateInput!) { createOnboardingTemplate(input: $i) { id } }`, {
      i: { name: "Short", tasks: [{ title: "Badge", assignee: "person", assignee_user_id: idOf(2) }, { title: "Lunch", assignee: "manager" }] },
    }, owner()),
  ).createOnboardingTemplate;
  // Efua joins Design; she's onboarded, Kofi (Design's lead) is her manager
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(1)] }, owner()));
  const ob = ok(await start({ user_id: idOf(1), start_date: today(), template_id: template.id })).startOnboarding;
  const [badge, lunch] = ob.tasks;

  // Yaw sees only his task; Efua and Kofi see everything
  const yaw = ok(await open(ob.id, as(2))).onboarding;
  assert.deepEqual([yaw.sees_all, yaw.tasks.map((t) => t.title)], [false, ["Badge"]]);
  assert.equal(ok(await open(ob.id, as(1))).onboarding.tasks.length, 2);
  assert.equal(ok(await open(ob.id, as(0))).onboarding.sees_all, true);
  assert.equal(ok(await api.gql(`{ myOnboarding { id } }`, {}, as(1))).myOnboarding.id, ob.id);
  // Yaw also has Abena's laptop to order, from the test before
  const yawTasks = ok(await api.gql(`{ myOnboardingTasks { title } }`, {}, as(2))).myOnboardingTasks.map((t) => t.title);
  assert.deepEqual(yawTasks.sort(), ["Badge", "Order a laptop"]);
  assert.equal(ok(await api.gql(`{ onboardingToDoCount }`, {}, as(2))).onboardingToDoCount, 2);

  // Only your own tasks (or HR)
  assert.match(err(await tick(lunch.id, true, as(2))), /isn't yours/);
  assert.equal(ok(await tick(badge.id, true, as(2))).setOnboardingTaskDone.done, true);
  assert.equal(ok(await tick(lunch.id, true, as(0))).setOnboardingTaskDone.done, true);
  await settle();
  assert.equal(ok(await open(ob.id)).onboarding.status, "completed");
  assert.equal(mailsTo(acme.owner.user.email, "onboardingComplete").length, 1);
  assert.match(err(await tick(badge.id, false, as(2))), /completed/);
});

test("HR changes one hire's checklist, reminds, and cancels (removing the invitation)", async () => {
  const ob = ok(await start({ person: { first_name: "Kojo", last_name: "Asare", email: "kojo@acme.test" }, start_date: inDays(3) })).startOnboarding;
  assert.equal(ob.task_count, 0);
  const add = (input) => api.gql(`mutation ($o: ID!, $i: OnboardingTaskInput!) { addOnboardingTask(onboarding_id: $o, input: $i) { id assignee title } }`, { o: ob.id, i: input }, owner());
  const a = ok(await add({ title: "Desk", assignee_user_id: idOf(2), due_date: inDays(-1) })).addOnboardingTask;
  const b = ok(await add({ title: "Hello", assignee_user_id: ob.user.id })).addOnboardingTask;
  assert.equal(b.assignee, "hire");
  ok(await api.gql(`mutation ($o: ID!, $ids: [ID!]!) { reorderOnboardingTasks(onboarding_id: $o, ids: $ids) { id } }`, { o: ob.id, ids: [b.id, a.id] }, owner()));
  assert.deepEqual(ok(await open(ob.id)).onboarding.tasks.map((t) => t.title), ["Hello", "Desk"]);
  ok(await api.gql(`mutation ($id: ID!, $i: OnboardingTaskInput!) { updateOnboardingTask(id: $id, input: $i) { title } }`, { id: a.id, i: { title: "Desk and chair" } }, owner()));
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { remindOnboardingTask(id: $id) }`, { id: a.id }, owner())).remindOnboardingTask, 1);
  await settle();
  assert.equal(mailsTo(acme.staff[2].user.email, "onboardingTaskReminder").length, 1);

  // Overdue: one email, once
  const companyId = Number(acme.company.id);
  await onboarding.runDaily(companyId, today());
  await onboarding.runDaily(companyId, today());
  await settle();
  assert.equal(mailsTo(acme.staff[2].user.email, "onboardingOverdue").length, 1);

  const cancelled = ok(await api.gql(`mutation ($id: ID!) { cancelOnboarding(id: $id, reason: "Changed their mind", cancel_invite: true) { id } }`, { id: ob.id }, owner()));
  assert.equal(cancelled.cancelOnboarding, null);
  assert.equal(await asAcme(() => models.User.count({ where: { email: "kojo@acme.test" } })), 0);
});

test("the first-day email goes once, with a new invitation for someone who hasn't joined", async () => {
  const ob = ok(await start({ person: { first_name: "Esi", last_name: "Bonsu", email: "esi@acme.test" }, start_date: today() })).startOnboarding;
  ok(await api.gql(`mutation ($o: ID!, $i: OnboardingTaskInput!) { addOnboardingTask(onboarding_id: $o, input: $i) { id } }`, { o: ob.id, i: { title: "Read the handbook", assignee_user_id: ob.user.id } }, owner()));
  const companyId = Number(acme.company.id);
  await onboarding.runDaily(companyId, today());
  await onboarding.runDaily(companyId, today());
  await settle();
  const first = mailsTo("esi@acme.test", "onboardingFirstDay");
  assert.equal(first.length, 1);
  assert.match(first[0].vars.tasks_html, /Read the handbook/);
  assert.equal(mailsTo("esi@acme.test", "invite").length, 2);
});

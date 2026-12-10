const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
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

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const settle = () => new Promise((r) => setTimeout(r, 200));
const mailsTo = (to, key) => outbox.filter((m) => m.to === to && m.key === key);

// Acme: the owner (HR), Kofi (leads Design), Efua (Design), Yaw and Ama
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const ownerId = () => acme.owner.user.id;
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date());
const inDays = (n) => moment(today()).add(n, "days").format("YYYY-MM-DD");

const OB = `id kind status start_date leave_reason disable_account account_disabled_at template_name user { id status } manager { id }
  tasks { id title assignee due_date done }`;
const offboard = (input, token = owner()) =>
  api.gql(`mutation ($i: StartOffboardingInput!) { startOffboarding(input: $i) { ${OB} } }`, { i: input }, token);
const saveTemplate = (input, kind, token = owner()) =>
  api.gql(`mutation ($i: OnboardingTemplateInput!, $k: String) { createOnboardingTemplate(input: $i, kind: $k) { id kind } }`, { i: input, k: kind }, token);

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 4 });
  design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0), idOf(1)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("checklists are kept apart by kind, each behind its own permission", async () => {
  ok(await saveTemplate({ name: "Standard", tasks: [{ title: "Welcome lunch", assignee: "manager" }] }));
  const off = ok(await saveTemplate({ name: "Standard", tasks: [{ title: "Return laptop", assignee: "hire", due_days: 0 }] }, "offboarding")).createOnboardingTemplate;
  assert.equal(off.kind, "offboarding");
  assert.match(err(await saveTemplate({ name: "standard", tasks: [] }, "offboarding")), /already/);
  assert.match(err(await saveTemplate({ name: "X", tasks: [] }, "sideways")), /onboarding or offboarding/i);

  const list = async (kind) => ok(await api.gql(`query ($k: String) { onboardingTemplates(kind: $k) { name kind } }`, { k: kind }, owner())).onboardingTemplates;
  assert.deepEqual((await list()).map((t) => t.kind), ["onboarding"]);
  assert.deepEqual((await list("offboarding")).map((t) => t.kind), ["offboarding"]);

  // Someone who may only run offboarding
  const role = ok(await api.gql(`mutation { createRole(name: "Exits", permissions: ["offboarding.manage"]) { id } }`, {}, owner())).createRole;
  ok(await api.gql(`mutation ($u: ID!, $r: [ID!]!) { setUserRoles(user_id: $u, role_ids: $r) { permissions } }`, { u: idOf(3), r: [role.id] }, owner()));
  assert.equal((await api.gql(`query { onboardingTemplates(kind: "offboarding") { id } }`, {}, as(3))).errors, undefined);
  assert.match(err(await api.gql(`{ onboardingTemplates { id } }`, {}, as(3))), /permission/i);
  assert.match(err(await api.gql(`mutation ($id: ID!, $i: OnboardingTemplateInput!) { updateOnboardingTemplate(id: $id, input: $i) { id } }`,
    { id: (await asAcme(() => models.OnboardingTemplate.findOne({ where: { kind: "onboarding" } }))).id, i: { name: "Mine", tasks: [] } }, as(3))), /permission/i);
});

test("someone leaves: tasks count from their last day, their manager and they are told", async () => {
  const template = await asAcme(() => models.OnboardingTemplate.findOne({ where: { kind: "offboarding" } }));
  ok(await api.gql(`mutation ($id: ID!, $i: OnboardingTemplateInput!) { updateOnboardingTemplate(id: $id, input: $i) { id } }`, {
    id: template.id,
    i: { name: "Standard", tasks: [{ title: "Hand over", assignee: "hire", due_days: -3 }, { title: "Exit interview", assignee: "manager", due_days: 0 }, { title: "Final pay", assignee: "hr", due_days: 5 }] },
  }, owner()));

  // An onboarding-only template can't be used
  const onTemplate = await asAcme(() => models.OnboardingTemplate.findOne({ where: { kind: "onboarding" } }));
  assert.match(err(await offboard({ user_id: idOf(1), last_day: inDays(10), template_id: onTemplate.id })), /checklist/i);
  assert.match(err(await offboard({ user_id: idOf(1), last_day: "soon" })), /last day/);

  const ob = ok(await offboard({ user_id: idOf(1), last_day: inDays(10), template_id: template.id, leave_reason: "resignation" })).startOffboarding;
  assert.equal(ob.kind, "offboarding");
  assert.equal(ob.manager.id, idOf(0));
  assert.equal(ob.disable_account, true);
  assert.equal(ob.leave_reason, "resignation");
  assert.deepEqual(ob.tasks.map((t) => [t.title, t.due_date]), [
    ["Hand over", inDays(7)],
    ["Exit interview", inDays(10)],
    ["Final pay", inDays(15)],
  ]);
  await settle();
  assert.equal(mailsTo(acme.staff[0].user.email, "offboardingTasks").length, 1);
  assert.equal(mailsTo(acme.staff[1].user.email, "offboardingYourTasks").length, 1);

  // Only one at a time, and it's not an onboarding
  assert.match(err(await offboard({ user_id: idOf(1), last_day: inDays(12) })), /already/);
  assert.equal(ok(await api.gql(`{ myOffboarding { id } }`, {}, as(1))).myOffboarding.id, ob.id);
  assert.equal(ok(await api.gql(`{ myOnboarding { id } }`, {}, as(1))).myOnboarding, null);
  const lists = async (kind) => ok(await api.gql(`query ($k: String) { onboardings(kind: $k) { items { id } } }`, { k: kind }, owner())).onboardings.items.map((x) => x.id);
  assert.deepEqual(await lists("offboarding"), [ob.id]);
  assert.ok(!(await lists()).includes(ob.id));

  // Someone with only offboarding.manage can open it
  assert.equal(ok(await api.gql(`query ($id: ID!) { onboarding(id: $id) { id } }`, { id: ob.id }, as(3))).onboarding.id, ob.id);
});

test("refused: yourself, the owner's account, invited people", async () => {
  const role = await asAcme(() => models.Role.findOne({ where: { name: "Exits" } }));
  assert.ok(role);
  assert.match(err(await offboard({ user_id: idOf(3), last_day: inDays(3), disable_account: false }, as(3))), /yourself/);
  assert.match(err(await offboard({ user_id: ownerId(), last_day: inDays(3) }, as(3))), /owner/);
  // Exits can't turn accounts off without people.status
  assert.match(err(await offboard({ user_id: idOf(2), last_day: inDays(3) }, as(3))), /turn accounts|permission/i);
  ok(await api.gql(`mutation { inviteUsers(invites: [{ email: "new@acme.test", first_name: "New", last_name: "Hire" }]) { id } }`, {}, owner()));
  const invited = await asAcme(() => models.User.findOne({ where: { email: "new@acme.test" } }));
  assert.match(err(await offboard({ user_id: String(invited.id), last_day: inDays(3) })), /invit/i);
});

test("their account is turned off the day after their last day, once", async () => {
  const ob = ok(await offboard({ user_id: idOf(2), last_day: inDays(-1), leave_reason: "contract_end" })).startOffboarding;
  const companyId = Number(acme.company.id);
  const first = await onboarding.runDaily(companyId, today());
  const second = await onboarding.runDaily(companyId, today());
  assert.equal(first.accountsClosed, 1);
  assert.equal(second.accountsClosed, 0);
  await settle();
  const yaw = ok(await api.gql(`query ($id: ID!) { onboarding(id: $id) { account_disabled_at user { status } } }`, { id: ob.id }, owner())).onboarding;
  assert.equal(yaw.user.status, "disabled");
  assert.ok(yaw.account_disabled_at);
  assert.equal(mailsTo(acme.owner.user.email, "offboardingAccountClosed").length, 1);
  assert.equal((await asAcme(() => models.User.findByPk(idOf(1)))).status, "active");
  assert.equal(err(await api.gql(`{ me { id } }`, {}, as(2))) !== undefined, true);
});

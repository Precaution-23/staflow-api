const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const moment = require("moment");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");

let api;
let acme;
let other;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

// Acme: the owner (HR), Kofi (leads Design), Efua (in Design) and Yaw
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const day = (n) => moment().add(n, "days").format("YYYY-MM-DD");

const C = `id pay_rate currency pay_schedule pay_per effective_date starts_on change_reason custom_values { label value }`;
const record = (input, token = owner()) => api.gql(`mutation ($i: CompensationInput!) { recordCompensation(input: $i) { ${C} } }`, { i: input }, token);
const historyOf = (userId, token = owner()) =>
  api.gql(`query ($u: ID) { compensation(user_id: $u) { current { ${C} } upcoming { ${C} } history { id } } }`, { u: userId }, token);
const base = { pay_schedule: "salary", pay_type: "full_time", pay_per: "month", overtime_status: "exempt" };

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  other = await companyWithStaff(api, { name: "Other", staff: 1 });
  const design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0), idOf(1)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("extra pay fields: typed, checked, archived rather than deleted", async () => {
  const save = (input, id) => api.gql(`mutation ($id: ID, $i: CompensationFieldInput!) { saveCompensationField(id: $id, input: $i) { id label type options required active } }`, { id, i: input }, owner());
  assert.match(err(await api.gql(`mutation { saveCompensationField(input: { label: "Grade", type: "text" }) { id } }`, {}, as(0))), /permission/);
  assert.match(err(await save({ label: "Grade", type: "choice", options: ["A"] })), /two choices/);
  const grade = ok(await save({ label: "Grade", type: "choice", options: ["G1", "G2", "G3"], required: true })).saveCompensationField;
  ok(await save({ label: "Bank", type: "text" }));
  assert.match(err(await save({ label: "grade", type: "text" })), /already a field/);
  const archived = ok(await save({ label: "Old code", type: "number" })).saveCompensationField;
  assert.equal(ok(await save({ active: false }, archived.id)).saveCompensationField.active, false);
  const fields = ok(await api.gql(`{ compensationFields { label } }`, {}, as(1))).compensationFields;
  assert.deepEqual(fields.map((f) => f.label), ["Grade", "Bank"]);
  assert.equal(grade.required, true);
});

test("HR records pay: checked, with extra fields; the current and upcoming entries", async () => {
  const fields = ok(await api.gql(`{ compensationFields { id label } }`, {}, owner())).compensationFields;
  const grade = fields.find((f) => f.label === "Grade");
  assert.match(err(await record({ ...base, user_id: idOf(1), pay_rate: 5000 }, as(0))), /permission/);
  assert.match(err(await record({ ...base, user_id: idOf(1), pay_rate: -1 })), /more than 0/);
  assert.match(err(await record({ ...base, user_id: idOf(1), pay_rate: 10.555 })), /2 decimal/);
  assert.match(err(await record({ ...base, user_id: idOf(1), pay_rate: 5000 })), /Grade: this is required/);
  assert.match(err(await record({ ...base, user_id: idOf(1), pay_rate: 5000, custom_values: [{ field_id: grade.id, value: "G9" }] })), /one of/);
  assert.match(err(await record({ ...base, user_id: idOf(1), pay_rate: 5000, effective_date: day(400), custom_values: [{ field_id: grade.id, value: "G1" }] })), /year ahead/);

  const first = ok(
    await record({ ...base, user_id: idOf(1), pay_rate: 5000, effective_date: day(-200), change_reason: "new_hire", custom_values: [{ field_id: grade.id, value: "G1" }] }),
  ).recordCompensation;
  assert.equal(first.currency, "GHS");
  assert.deepEqual(first.custom_values, [{ label: "Grade", value: "G1" }]);
  ok(await record({ ...base, user_id: idOf(1), pay_rate: 5600, effective_date: day(-10), change_reason: "salary_increment", custom_values: [{ field_id: grade.id, value: "G2" }] }));
  ok(await record({ ...base, user_id: idOf(1), pay_rate: 6500, effective_date: day(30), change_reason: "promotion", currency: "usd", custom_values: [{ field_id: grade.id, value: "G3" }] }));

  const h = ok(await historyOf(idOf(1))).compensation;
  assert.equal(h.current.pay_rate, 5600);
  assert.deepEqual([h.upcoming.pay_rate, h.upcoming.currency], [6500, "USD"]);
  assert.equal(h.history.length, 3);

  // Correcting an entry
  const fixed = ok(await api.gql(`mutation ($id: ID!) { updateCompensation(id: $id, input: { comment: "Typo fixed", pay_rate: 5100 }) { pay_rate } }`, { id: first.id }, owner())).updateCompensation;
  assert.equal(fixed.pay_rate, 5100);
});

test("who sees pay: yourself, your manager, HR; nobody else, and never another company", async () => {
  // Efua sees her own; Kofi (her manager) sees hers; Yaw doesn't
  assert.equal(ok(await historyOf(null, as(1))).compensation.current.pay_rate, 5600);
  assert.equal(ok(await historyOf(idOf(1), as(0))).compensation.current.pay_rate, 5600);
  assert.match(err(await historyOf(idOf(1), as(2))), /only see your own/);
  // Efua can't see Kofi's
  assert.match(err(await historyOf(idOf(0), as(1))), /only see your own/);
  assert.match(err(await api.gql(`{ payOverview { user { id } } }`, {}, as(0))), /permission/);
  const overview = ok(await api.gql(`{ payOverview { user { id } current { pay_rate } upcoming { pay_rate } } }`, {}, owner())).payOverview;
  assert.equal(overview.find((r) => r.user.id === idOf(1)).current.pay_rate, 5600);
  assert.equal(overview.find((r) => r.user.id === idOf(2)).current, null);
  // Another company's HR sees nothing of Acme's people
  const theirs = ok(await historyOf(idOf(1), other.owner.access_token)).compensation;
  assert.deepEqual([theirs.current, theirs.history.length], [null, 0]);
});

test("benefits: a catalogue, enrolments with coverage dates, archived benefits can't take new people", async () => {
  const save = (input, id) => api.gql(`mutation ($id: ID, $i: BenefitInput!) { saveBenefit(id: $id, input: $i) { id name category active enrolled_count } }`, { id, i: input }, owner());
  assert.match(err(await save({ name: "Health", category: "spa" })), /Choose one of/);
  const health = ok(await save({ name: "Health insurance", category: "health", provider: "Acacia" })).saveBenefit;
  const pension = ok(await save({ name: "Tier 2 pension", category: "pension" })).saveBenefit;
  assert.match(err(await save({ name: "health insurance" })), /already a benefit/);

  const enrol = (input) => api.gql(`mutation ($i: UserBenefitInput!) { enrolInBenefit(input: $i) { id covering benefit { name } } }`, { i: input }, owner());
  assert.match(err(await enrol({ user_id: idOf(1), benefit_id: health.id, coverage_start: day(5), coverage_end: day(1) })), /end after/);
  const e1 = ok(await enrol({ user_id: idOf(1), benefit_id: health.id, reference: "ACA-123", coverage_start: day(-30) })).enrolInBenefit;
  assert.equal(e1.covering, true);
  assert.match(err(await enrol({ user_id: idOf(1), benefit_id: health.id })), /already has/);
  const future = ok(await enrol({ user_id: idOf(1), benefit_id: pension.id, coverage_start: day(10) })).enrolInBenefit;
  assert.equal(future.covering, false);

  // Several people at once, all or none
  const gym = ok(await save({ name: "Gym membership", category: "other" })).saveBenefit;
  const enrolMany = (ids, input, token = owner()) =>
    api.gql(`mutation ($b: ID!, $u: [ID!]!, $i: UserBenefitInput) { enrolPeopleInBenefit(benefit_id: $b, user_ids: $u, input: $i) { user { id } coverage_start } }`, { b: gym.id, u: ids, i: input }, token);
  assert.match(err(await enrolMany([idOf(0)], {}, as(1))), /permission|can't|not allowed/i);
  assert.match(err(await enrolMany([], {})), /at least one/);
  const many = ok(await enrolMany([idOf(0), idOf(2)], { coverage_start: day(-1) })).enrolPeopleInBenefit;
  assert.deepEqual(many.map((e) => e.user.id).sort(), [idOf(0), idOf(2)].sort());
  assert.ok(many.every((e) => e.coverage_start === day(-1)));
  assert.match(err(await enrolMany([idOf(1), idOf(2)], {})), /already has Gym membership/);
  const gymNow = ok(await api.gql(`{ benefits { name enrolled_count } }`, {}, owner())).benefits.find((b) => b.name === "Gym membership");
  assert.equal(gymNow.enrolled_count, 2, "nobody was added when one was already in");

  const mine = ok(await api.gql(`{ userBenefits { benefit { name } reference } }`, {}, as(1))).userBenefits;
  assert.deepEqual(mine.map((b) => b.benefit.name).sort(), ["Health insurance", "Tier 2 pension"]);
  assert.match(err(await api.gql(`query ($u: ID) { userBenefits(user_id: $u) { id } }`, { u: idOf(1) }, as(2))), /only see your own/);

  const catalogue = ok(await api.gql(`{ benefits { name enrolled_count } }`, {}, owner())).benefits;
  assert.equal(catalogue.find((b) => b.name === "Health insurance").enrolled_count, 1);

  ok(await save({ active: false }, pension.id));
  assert.match(err(await enrol({ user_id: idOf(2), benefit_id: pension.id })), /archived/);
  assert.deepEqual(ok(await api.gql(`{ benefits { name } }`, {}, as(1))).benefits.map((b) => b.name).sort(), ["Gym membership", "Health insurance"]);
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { removeUserBenefit(id: $id) }`, { id: future.id }, owner())).removeUserBenefit, true);
});

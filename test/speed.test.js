const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, makeCompany, startServer } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const { signAccess } = require("../src/helpers/jwt");

// Lists must cost the same number of database queries however long they are,
// and the fields of one query share one look-up of who's calling.

let app, owner, token;
const PEOPLE = `query P($limit: Int) { people(limit: $limit) { total items { id avatar { id } roles { id name } job { job_title } departments { is_primary department { name } } } } }`;

// How many queries a call runs
async function counted(fn) {
  let n = 0;
  const was = sequelize.options.logging;
  sequelize.options.logging = () => (n += 1);
  try {
    return { result: await fn(), n };
  } finally {
    sequelize.options.logging = was;
  }
}

before(async () => {
  await resetDb();
  app = await startServer();
  const made = await makeCompany("Speed");
  owner = made.user ?? made.owner;
  token = signAccess(owner);
  await tenancy.runAs({ companyId: owner.company_id, userId: owner.id }, async () => {
    const base = { company_id: owner.company_id };
    const [zeta, alpha] = await models.Role.bulkCreate([
      { ...base, name: "Zeta", permissions: ["people.edit"] },
      { ...base, name: "Alpha", permissions: ["people.invite"] },
    ], { returning: true });
    const [ops, art] = await models.Department.bulkCreate([{ ...base, name: "Ops" }, { ...base, name: "Art" }], { returning: true });
    for (let i = 0; i < 8; i += 1) {
      const u = await models.User.create({ ...base, email: `s${i}@example.com`, first_name: `S${i}`, last_name: "Test", status: "active" });
      if (i % 2) await models.UserRole.bulkCreate([{ ...base, user_id: u.id, role_id: zeta.id }, { ...base, user_id: u.id, role_id: alpha.id }]);
      if (i % 3) await models.DepartmentMember.bulkCreate([
        { ...base, user_id: u.id, department_id: art.id, is_primary: false },
        { ...base, user_id: u.id, department_id: ops.id, is_primary: true },
      ]);
    }
  });
});
after(async () => {
  await app.close();
  await sequelize.close();
});

test("a longer list of people takes no more queries", async () => {
  const few = await counted(() => app.gql(PEOPLE, { limit: 3 }, token));
  const all = await counted(() => app.gql(PEOPLE, { limit: 50 }, token));
  assert.equal(all.result.data.people.items.length, 9);
  assert.equal(all.n, few.n);
});

test("the list shows the same roles and departments, in the same order, as each person's own page", async () => {
  const { data } = await app.gql(PEOPLE, { limit: 50 }, token);
  for (const p of data.people.items) {
    const one = await app.gql(`query O($id: ID!) { person(id: $id) { id avatar { id } roles { id name } job { job_title } departments { is_primary department { name } } } }`, { id: p.id }, token);
    assert.deepEqual(p, one.data.person);
  }
  const s5 = data.people.items.at(-3);
  assert.deepEqual(s5.roles.map((r) => r.name), ["Alpha", "Zeta"]);
  assert.deepEqual(s5.departments.map((d) => d.department.name), ["Ops", "Art"]);
});

test("the fields of one query share one look-up of who's calling", async () => {
  const one = await counted(() => app.gql("query A { signingToDoCount }", {}, token));
  const two = await counted(() => app.gql("query B { signingToDoCount onboardingToDoCount }", {}, token));
  assert.equal(two.n, one.n + 1);
});

test("everyone's managers at once are the same as one at a time", async () => {
  const { managerOf, managersOfAll, reportsOf } = require("../src/helpers/orgChart");
  await tenancy.runAs({ companyId: owner.company_id, userId: owner.id }, async () => {
    const base = { company_id: owner.company_id };
    // Top (led) > Middle (no lead) > Low (led by someone whose main department it is)
    const top = await models.Department.create({ ...base, name: "Top" });
    const middle = await models.Department.create({ ...base, name: "Middle", parent_id: top.id });
    const low = await models.Department.create({ ...base, name: "Low", parent_id: middle.id });
    const person = (n) => models.User.create({ ...base, email: `m-${n}@example.com`, first_name: n, last_name: "Chart", status: "active" });
    const [boss, mid, lead, staff, nobody] = await Promise.all(["Boss", "Mid", "Lead", "Staff", "Nobody"].map(person));
    const join = (u, d, is_lead = false, is_primary = true) => models.DepartmentMember.create({ ...base, user_id: u.id, department_id: d.id, is_lead, is_primary });
    await join(boss, top, true);
    await join(mid, middle);
    await join(lead, low, true);
    await join(staff, low);
    await join(staff, top, false, false);
    const all = await managersOfAll();
    for (const u of await models.User.findAll()) assert.equal(all.get(u.id) ?? null, await managerOf(u.id), u.first_name);
    assert.equal(all.get(boss.id), null);
    assert.equal(all.get(mid.id), boss.id);
    assert.equal(all.get(lead.id), boss.id);
    assert.equal(all.get(staff.id), lead.id);
    assert.equal(all.get(nobody.id) ?? null, null);
    assert.deepEqual(await reportsOf(lead.id), [staff.id]);
  });
});

const LISTS = {
  payrollPeople: `{ payrollPeople { user { id full_name job { job_title } } issues } }`,
  payOverview: `{ payOverview { user { id full_name job { job_title } } benefit_count } }`,
  performanceRoster: `{ performanceRoster(year: 2026, scope: "all") { user { id job { job_title } } agreement { id progress objective_count manager { id full_name } } } }`,
  reportsOverview: `{ reportsOverview(from: "2026-01-01", to: "2026-12-31") { key summary { label value } } }`,
};
test("payroll, pay, performance and reports take no more queries as a company grows", async () => {
  const before = {};
  for (const [k, q] of Object.entries(LISTS)) {
    const r = await counted(() => app.gql(q, {}, token));
    assert.equal(r.result.errors, undefined, JSON.stringify(r.result.errors));
    before[k] = r.n;
  }
  await tenancy.runAs({ companyId: owner.company_id, userId: owner.id }, async () => {
    const dept = await models.Department.findOne({ where: { name: "Top" } });
    for (let i = 0; i < 6; i += 1) {
      const base = { company_id: owner.company_id };
      const u = await models.User.create({ ...base, email: `g${i}@example.com`, first_name: `G${i}`, last_name: "Grow", status: "active" });
      await models.DepartmentMember.create({ ...base, user_id: u.id, department_id: dept.id, is_primary: true });
    }
  });
  for (const [k, q] of Object.entries(LISTS)) {
    const r = await counted(() => app.gql(q, {}, token));
    assert.ok(r.n <= before[k], `${k}: ${before[k]} then ${r.n}`);
  }
});

test("the pay overview counts every benefit that covers someone today", async () => {
  const base = { company_id: owner.company_id };
  await tenancy.runAs({ companyId: owner.company_id, userId: owner.id }, async () => {
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const names = ["Health", "Pension", "Gym", "Old", "Later"];
    const made = await Promise.all(names.map((name) => models.Benefit.create({ ...base, name, category: "other" })));
    const dates = [{}, { coverage_start: day(-30) }, { coverage_start: day(-30), coverage_end: day(30) }, { coverage_end: day(-5) }, { coverage_start: day(5) }];
    for (const [i, b] of made.entries()) await models.UserBenefit.create({ ...base, user_id: owner.id, benefit_id: b.id, ...dates[i] });
  });
  const { data } = await app.gql(LISTS.payOverview, {}, token);
  assert.equal(data.payOverview.find((r) => r.user.id === String(owner.id)).benefit_count, 3);
});

test("who has read an announcement or a document takes no more queries for more people", async () => {
  const base = { company_id: owner.company_id };
  const as = (fn) => tenancy.runAs({ companyId: owner.company_id, userId: owner.id }, fn);
  const file = await as(() => models.File.create({ ...base, bucket: "private", path: "h.pdf", area: "documents", original_name: "h.pdf", content_type: "application/pdf", status: "ready", size: 1, uploaded_by: owner.id }));
  const [a, doc] = await as(() => Promise.all([
    models.Announcement.create({ ...base, title: "Hello", body: "Hello", category: "news", audience: "everyone", status: "published", published_at: new Date(), created_by: owner.id }),
    models.CompanyDocument.create({ ...base, title: "Handbook", shared_with: "everyone", must_read: true, file_id: file.id, created_by: owner.id }),
  ]));
  const user = "user { id avatar { id } roles { id } job { job_title } departments { department { name } } }";
  const lists = {
    announcement: `{ list: announcementReaders(id: ${a.id}) { ${user} read_at } }`,
    document: `{ list: documentReadStatus(id: ${doc.id}) { ${user} confirmed_at } }`,
  };
  const run = async (q) => {
    const r = await counted(() => app.gql(q, {}, token));
    assert.equal(r.result.errors, undefined, JSON.stringify(r.result.errors));
    return { n: r.n, people: r.result.data.list.length };
  };
  const few = {};
  for (const [k, q] of Object.entries(lists)) few[k] = await run(q);
  await as(async () => {
    for (let i = 0; i < 5; i += 1) await models.User.create({ ...base, email: `r${i}@example.com`, first_name: `R${i}`, last_name: "Reader", status: "active" });
  });
  for (const [k, q] of Object.entries(lists)) {
    const more = await run(q);
    assert.equal(more.people, few[k].people + 5);
    assert.ok(more.n <= few[k].n, `${k}: ${few[k].n} then ${more.n}`);
  }
});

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

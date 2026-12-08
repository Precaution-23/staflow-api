const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, makeCompany, unique } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");

const { Company, User, File } = models;

let a;
let b;

before(async () => {
  await resetDb();
  a = await makeCompany("Acme");
  b = await makeCompany("Bolt");
  await tenancy.runAs({ companyId: b.company.id }, () =>
    User.create({ email: `staff-${unique()}@example.com`, first_name: "Kofi", last_name: "Bolt" }),
  );
});

after(() => sequelize.close());

test("sign-up gave each company its own id and owner", () => {
  assert.notEqual(a.company.id, b.company.id);
  assert.equal(a.owner.company_id, a.company.id);
  assert.equal(a.owner.is_owner, true);
});

test("a company sees only its own users, even with no where clause", async () => {
  const users = await tenancy.runAs({ companyId: a.company.id }, () => User.findAll());
  assert.deepEqual(
    users.map((u) => u.company_id),
    [a.company.id],
  );
  const raw = await tenancy.runAs({ companyId: a.company.id }, () =>
    sequelize.query("SELECT company_id FROM users", { type: sequelize.QueryTypes.SELECT }),
  );
  assert.ok(raw.every((r) => r.company_id === a.company.id));
});

test("a company can't read another company's row by id", async () => {
  const found = await tenancy.runAs({ companyId: a.company.id }, () => User.findByPk(b.owner.id));
  assert.equal(found, null);
  const company = await tenancy.runAs({ companyId: a.company.id }, () => Company.findByPk(b.company.id));
  assert.equal(company, null);
});

test("a company can't write into another company", async () => {
  await assert.rejects(
    tenancy.runAs({ companyId: a.company.id }, () =>
      User.create({
        company_id: b.company.id,
        email: `sneaky-${unique()}@example.com`,
        first_name: "S",
        last_name: "Neaky",
      }),
    ),
    /row-level security/,
  );
  const [, result] = await tenancy.runAs({ companyId: a.company.id }, () =>
    sequelize.query("UPDATE users SET first_name = 'Hacked' WHERE company_id = :id", {
      replacements: { id: b.company.id },
    }),
  );
  assert.equal(result.rowCount, 0);
});

test("with no company (public), tenant tables show nothing", async () => {
  const users = await tenancy.runPublic(() => User.findAll());
  assert.equal(users.length, 0);
  const files = await File.findAll();
  assert.equal(files.length, 0);
});

test("the company sticks through transactions and pooled connections", async () => {
  // Interleave both companies on the pool
  const counts = await Promise.all(
    Array.from({ length: 20 }, (_, i) => {
      const company = i % 2 ? a : b;
      return tenancy.runAs({ companyId: company.company.id }, () =>
        sequelize.transaction(async (transaction) => {
          const rows = await User.findAll({ transaction });
          return { want: company.company.id, got: [...new Set(rows.map((r) => r.company_id))] };
        }),
      );
    }),
  );
  counts.forEach(({ want, got }) => assert.deepEqual(got, [want]));
});

test("lookups before sign-in only give ids", async () => {
  const [[row]] = await sequelize.query("SELECT * FROM staflow_user_by_email(:e)", {
    replacements: { e: `  ${b.owner.email.toUpperCase()} ` },
  });
  assert.deepEqual(row, { user_id: b.owner.id, company_id: b.company.id });
  const [[slug]] = await sequelize.query("SELECT staflow_company_by_slug(:s) AS id", {
    replacements: { s: a.company.slug },
  });
  assert.equal(slug.id, a.company.id);
});

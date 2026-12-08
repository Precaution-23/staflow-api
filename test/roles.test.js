const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");
const { KEYS } = require("../src/helpers/permissions");

let api;
let acme;
let bolt;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;

const ROLES = `{ roles { id key name built_in permissions people_count can_assign } }`;
const CREATE = `mutation ($n: String!, $p: [String!]!, $d: String) { createRole(name: $n, permissions: $p, description: $d) { id name permissions } }`;
const UPDATE = `mutation ($id: ID!, $n: String, $p: [String!]) { updateRole(id: $id, name: $n, permissions: $p) { id name permissions } }`;
const SET = `mutation ($u: ID!, $r: [ID!]!) { setUserRoles(user_id: $u, role_ids: $r) { roles { name } permissions } }`;
const ME = `{ me { is_owner roles { name } permissions } }`;
const PEOPLE = `query ($r: ID, $s: String) { people(role_id: $r, status: $s) { items { id first_name status } } }`;

const owner = () => acme.owner.access_token;
// Kofi, Efua, Yaw, Akosua: staff with no roles to start with
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
let hrAdmin;

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 4 });
  bolt = await companyWithStaff(api, { name: "Bolt", staff: 1 });
  hrAdmin = ok(await api.gql(ROLES, {}, owner())).roles[0];
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("every company starts with HR admin, which has every permission and can't be changed", async () => {
  assert.equal(hrAdmin.key, "hr_admin");
  assert.equal(hrAdmin.built_in, true);
  assert.deepEqual(hrAdmin.permissions, KEYS);
  assert.equal(hrAdmin.can_assign, true);
  assert.match(err(await api.gql(UPDATE, { id: hrAdmin.id, n: "Boss" }, owner())), /built in/);
  assert.match(err(await api.gql(`mutation ($id: ID!) { deleteRole(id: $id) }`, { id: hrAdmin.id }, owner())), /built in/);

  // The permission list, in order, for the Roles screen
  const perms = ok(await api.gql(`{ permissions { key area title } }`, {}, as(0))).permissions;
  assert.deepEqual(perms.map((p) => p.key), KEYS);

  // The owner has everything without any role; staff start with nothing
  assert.deepEqual(ok(await api.gql(ME, {}, owner())).me, { is_owner: true, roles: [], permissions: KEYS });
  assert.deepEqual(ok(await api.gql(ME, {}, as(0))).me, { is_owner: false, roles: [], permissions: [] });
});

test("with no role you can't do HR's work", async () => {
  const tries = [
    [`mutation { inviteUsers(invites: [{ email: "x@example.com", first_name: "X", last_name: "Y" }]) { id } }`, /invite people/],
    [`mutation { createDepartment(name: "Shadow") { id } }`, /change departments/],
    [`mutation { updateCompany(input: { name: "Mine" }) { id } }`, /company settings/],
    [`mutation { updateCompany(input: { brand_color: "#000000" }) { id } }`, /change branding/],
    [`mutation { createRole(name: "Me", permissions: []) { id } }`, /manage roles/],
    [`mutation { setUserStatus(user_id: ${idOf(1)}, status: "disabled") { id } }`, /turn accounts/],
    [`mutation { updatePerson(user_id: ${idOf(1)}, first_name: "Z") { id } }`, /people's records/],
  ];
  for (const [q, message] of tries) assert.match(err(await api.gql(q, {}, as(0))), message, q);
  // Someone else's personal details stay hidden
  const other = ok(await api.gql(`query ($id: ID!) { person(id: $id) { profile { date_of_birth } } }`, { id: idOf(1) }, as(0)));
  assert.equal(other.person.profile, null);
});

test("a custom role gives exactly its permissions, and only to the people who have it", async () => {
  const office = ok(await api.gql(CREATE, { n: "  Office   manager ", p: ["people.status", "people.invite"], d: "Front desk" }, owner())).createRole;
  assert.equal(office.name, "Office manager");
  assert.deepEqual(office.permissions, ["people.invite", "people.status"]);

  ok(await api.gql(SET, { u: idOf(0), r: [office.id] }, owner()));
  const invited = ok(
    await api.gql(`mutation { inviteUsers(invites: [{ email: "front-${Date.now()}@example.com", first_name: "Desk", last_name: "Hire" }]) { id } }`, {}, as(0)),
  ).inviteUsers[0];
  // They see invited people now (they work on them)
  const list = ok(await api.gql(PEOPLE, {}, as(0))).people.items;
  assert.ok(list.some((p) => p.id === invited.id));
  // Nothing more than the role allows
  assert.match(err(await api.gql(`mutation { createDepartment(name: "Nope") { id } }`, {}, as(0))), /change departments/);
  const other = ok(await api.gql(`query ($id: ID!) { person(id: $id) { profile { date_of_birth } } }`, { id: idOf(1) }, as(0)));
  assert.equal(other.person.profile, null);
  // Someone without the role still can't
  assert.match(err(await api.gql(`mutation { setUserStatus(user_id: ${idOf(2)}, status: "disabled") { id } }`, {}, as(1))), /turn accounts/);
  // And inviting with a role needs roles.manage
  const withRole = await api.gql(
    `mutation ($r: [ID!]) { inviteUsers(invites: [{ email: "r-${Date.now()}@example.com", first_name: "A", last_name: "B", role_ids: $r }]) { id } }`,
    { r: [office.id] },
    as(0),
  );
  assert.match(err(withRole), /give people roles/);
});

test("several roles add up, and taking one away takes its permissions at once", async () => {
  const brand = ok(await api.gql(CREATE, { n: "Brand", p: ["company.branding"] }, owner())).createRole;
  const depts = ok(await api.gql(CREATE, { n: "Org chart", p: ["departments.manage"] }, owner())).createRole;
  const both = ok(await api.gql(SET, { u: idOf(1), r: [brand.id, depts.id] }, owner())).setUserRoles;
  assert.deepEqual(both.permissions, ["departments.manage", "company.branding"]);
  ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, as(1)));
  ok(await api.gql(`mutation { updateCompany(input: { welcome_message: "Hi" }) { id } }`, {}, as(1)));
  // Branding doesn't open the rest of the settings
  assert.match(err(await api.gql(`mutation { updateCompany(input: { name: "X" }) { id } }`, {}, as(1))), /company settings/);

  ok(await api.gql(SET, { u: idOf(1), r: [brand.id] }, owner()));
  assert.match(err(await api.gql(`mutation { createDepartment(name: "Design 2") { id } }`, {}, as(1))), /change departments/);
});

test("no giving away what you don't have", async () => {
  // Yaw can manage roles and invite people, nothing else
  const roleAdmin = ok(await api.gql(CREATE, { n: "Role admin", p: ["roles.manage", "people.invite"] }, owner())).createRole;
  ok(await api.gql(SET, { u: idOf(2), r: [roleAdmin.id] }, owner()));

  // A role with only what he has: fine; with more: refused
  const greeter = ok(await api.gql(CREATE, { n: "Greeter", p: ["people.invite"] }, as(2))).createRole;
  assert.match(err(await api.gql(CREATE, { n: "Snoop", p: ["people.private"] }, as(2))), /only include permissions you have/);
  assert.match(err(await api.gql(UPDATE, { id: greeter.id, p: ["people.invite", "people.edit"] }, as(2))), /only include permissions you have/);

  // He can give Greeter, but not HR admin or a role with more than he has
  ok(await api.gql(SET, { u: idOf(3), r: [greeter.id] }, as(2)));
  assert.match(err(await api.gql(SET, { u: idOf(3), r: [greeter.id, hrAdmin.id] }, as(2))), /can't give or take away HR admin/);
  const roles = ok(await api.gql(ROLES, {}, as(2))).roles;
  assert.equal(roles.find((r) => r.key === "hr_admin").can_assign, false);
  assert.equal(roles.find((r) => r.name === "Greeter").can_assign, true);
  // Nor change or delete a role with more than he has
  const office = roles.find((r) => r.name === "Office manager");
  assert.match(err(await api.gql(UPDATE, { id: office.id, n: "Desk" }, as(2))), /permissions you don't have/);
  assert.match(err(await api.gql(`mutation ($id: ID!) { deleteRole(id: $id) }`, { id: office.id }, as(2))), /permissions you don't have/);
  // Nor take away a role he couldn't give
  ok(await api.gql(SET, { u: idOf(0), r: [office.id, hrAdmin.id] }, owner()));
  assert.match(err(await api.gql(SET, { u: idOf(0), r: [] }, as(2))), /can't give or take away/);
  // Nor his own roles, nor the owner's
  assert.match(err(await api.gql(SET, { u: idOf(2), r: [roleAdmin.id, greeter.id] }, as(2))), /your own roles/);
  assert.match(err(await api.gql(SET, { u: acme.owner.user.id, r: [] }, owner())), /your own roles/);
  const hrToken = as(0);
  assert.match(err(await api.gql(SET, { u: acme.owner.user.id, r: [greeter.id] }, hrToken)), /owner can already do everything/);
});

test("role names are checked, and deleting a role takes it away from everyone", async () => {
  assert.match(err(await api.gql(CREATE, { n: "office MANAGER", p: [] }, owner())), /already a role with that name/);
  assert.match(err(await api.gql(CREATE, { n: "Owner", p: [] }, owner())), /already used by StaFlow/);
  assert.match(err(await api.gql(CREATE, { n: "", p: [] }, owner())), /Give the role a name/);
  assert.match(err(await api.gql(CREATE, { n: "Odd", p: ["payroll.everything"] }, owner())), /Unknown permission/);

  const temp = ok(await api.gql(CREATE, { n: "Temp", p: ["departments.manage"] }, owner())).createRole;
  ok(await api.gql(SET, { u: idOf(3), r: [temp.id] }, owner()));
  assert.equal(ok(await api.gql(ROLES, {}, owner())).roles.find((r) => r.id === temp.id).people_count, 1);
  ok(await api.gql(`mutation ($id: ID!) { deleteRole(id: $id) }`, { id: temp.id }, owner()));
  assert.ok(!ok(await api.gql(ME, {}, as(3))).me.roles.some((r) => r.name === "Temp"));
  assert.match(err(await api.gql(`mutation { createDepartment(name: "Gone") { id } }`, {}, as(3))), /change departments/);
});

test("people can be listed by role, owner, or no role", async () => {
  const names = async (r) => ok(await api.gql(PEOPLE, { r }, owner())).people.items.map((p) => p.first_name).sort();
  assert.deepEqual(await names("owner"), ["Ama"]);
  assert.deepEqual(await names(hrAdmin.id), ["Kofi"]);
  // Efua has Brand; the owner isn't "no role"; Akosua's role was deleted
  const none = await names("none");
  assert.ok(!none.includes("Ama"));
  assert.ok(!none.includes("Efua"));
  assert.ok(none.includes("Akosua"));
  assert.ok(none.includes("Desk"));
});

test("roles stay inside their company", async () => {
  const boltRoles = ok(await api.gql(ROLES, {}, bolt.owner.access_token)).roles;
  assert.deepEqual(boltRoles.map((r) => r.name), ["HR admin"]);
  // An Acme role id given at Bolt isn't found
  const acmeRole = ok(await api.gql(ROLES, {}, owner())).roles.find((r) => r.name === "Greeter");
  const res = await api.gql(SET, { u: bolt.staff[0].user.id, r: [acmeRole.id] }, bolt.owner.access_token);
  assert.match(err(res), /Choose roles from the list/);
  assert.match(err(await api.gql(UPDATE, { id: acmeRole.id, n: "Mine" }, bolt.owner.access_token)), /Role not found/);
});

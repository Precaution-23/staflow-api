const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");

let api;
let acme;
let bolt;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const fields = (res) => res.errors[0].extensions?.fields?.map((f) => f.field) ?? [res.errors[0].message];

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
  bolt = await companyWithStaff(api, { name: "Bolt", staff: 1 });
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

const hr = () => acme.owner.access_token;
const kofi = () => acme.staff[0];

test("everyone gets an employee number in order; HR can change the format", async () => {
  assert.deepEqual(
    [acme.owner, ...acme.staff].map((s) => s.user.employee_number),
    ["0001", "0002", "0003", "0004"],
  );
  ok(await api.gql(`mutation { updateCompany(input: { employee_number_prefix: "acm-", employee_number_padding: 3 }) { employee_number_prefix } }`, {}, hr()));
  const inv = ok(await api.gql(`mutation { inviteUsers(invites: [{ email: "new-hire-${Date.now()}@example.com", first_name: "New", last_name: "Hire" }]) { employee_number } }`, {}, hr()));
  assert.equal(inv.inviteUsers[0].employee_number, "ACM-005");

  const taken = await api.gql(`mutation ($id: ID!) { updatePerson(user_id: $id, employee_number: "0002") { id } }`, { id: acme.staff[1].user.id }, hr());
  assert.match(taken.errors[0].message, /already someone else's/);
});

test("company settings are checked, and only HR may change them", async () => {
  const bad = await api.gql(
    `mutation { updateCompany(input: { name: "", timezone: "Mars/Olympus", currency: "XYZ", country: "ZZ", week_start: 3, reply_to_email: "nope", slug: "login" }) { id } }`,
    {},
    hr(),
  );
  assert.deepEqual(fields(bad), ["name", "slug", "country", "timezone", "currency", "week_start", "reply_to_email"]);

  const good = ok(
    await api.gql(
      `mutation { updateCompany(input: { legal_name: "Acme Ghana Limited", timezone: "Africa/Lagos", currency: "ngn", country: "ng", brand_color: "#ffe066", welcome_message: "Akwaaba!", default_theme: "dark", slug: "acme-hq" }) { legal_name timezone currency country brand_color brand_color_dark welcome_message default_theme slug } }`,
      {},
      hr(),
    ),
  );
  assert.deepEqual(good.updateCompany, {
    legal_name: "Acme Ghana Limited",
    timezone: "Africa/Lagos",
    currency: "NGN",
    country: "NG",
    brand_color: "#8f7200",
    brand_color_dark: "#b38e00",
    welcome_message: "Akwaaba!",
    default_theme: "dark",
    slug: "acme-hq",
  });
  const staff = await api.gql(`mutation { updateCompany(input: { name: "Mine now" }) { id } }`, {}, kofi().access_token);
  assert.match(staff.errors[0].message, /permission to change company settings/);
  const taken = await api.gql(`mutation { updateCompany(input: { slug: "${bolt.company.slug}" }) { id } }`, {}, hr());
  assert.match(taken.errors[0].message, /uses or has used that link/);
});

test("branding: logo, icon (with favicon) and sign-in photo; replacing removes the old file", async () => {
  const png = async (w, h, color) =>
    (await sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer()).toString("base64");
  const UPLOAD = `mutation ($k: String!, $d: String!) { uploadBranding(kind: $k, file_name: "x.png", file_type: "image/png", data: $d) { logo { id url } icon { url } favicon { url } login_photo { url } login_background } }`;

  const first = ok(await api.gql(UPLOAD, { k: "logo", d: await png(1200, 300, "#e11d48") }, hr())).uploadBranding;
  const logo = await fetch(first.logo.url);
  assert.equal(logo.status, 200);
  const meta = await sharp(Buffer.from(await logo.arrayBuffer())).metadata();
  assert.equal(meta.height, 300);

  const second = ok(await api.gql(UPLOAD, { k: "logo", d: await png(800, 200, "#0ea5e9") }, hr())).uploadBranding;
  assert.notEqual(second.logo.id, first.logo.id);
  assert.equal((await fetch(first.logo.url)).status, 404);

  const icon = ok(await api.gql(UPLOAD, { k: "icon", d: await png(512, 512, "#22c55e") }, hr())).uploadBranding;
  assert.ok(icon.favicon.url);
  const photo = ok(await api.gql(UPLOAD, { k: "login_photo", d: await png(2400, 1600, "#334155") }, hr())).uploadBranding;
  assert.equal(photo.login_background, "photo");

  // Invitations now carry the logo
  const logoEmail = `logo-${Date.now()}@example.com`;
  ok(await api.gql(`mutation ($e: String!) { inviteUsers(invites: [{ email: $e, first_name: "Lo", last_name: "Go" }]) { id } }`, { e: logoEmail }, hr()));
  assert.ok((await waitForEmail(logoEmail, "invite")).html.includes(second.logo.url));

  const removed = ok(await api.gql(`mutation { removeBranding(kind: "login_photo") { login_photo { url } login_background } }`, {}, hr()));
  assert.deepEqual(removed.removeBranding, { login_photo: null, login_background: "dots_waves" });

  const staff = await api.gql(UPLOAD, { k: "logo", d: await png(10, 10, "#000") }, kofi().access_token);
  assert.match(staff.errors[0].message, /can't change/);
});

test("avatars: your own, or anyone's for HR; links are private", async () => {
  const jpg = (await sharp({ create: { width: 900, height: 600, channels: 3, background: "#f97316" } }).jpeg().toBuffer()).toString("base64");
  const AVATAR = `mutation ($id: ID, $d: String!) { uploadAvatar(user_id: $id, file_name: "me.jpg", file_type: "image/jpeg", data: $d) { avatar { url } } }`;
  const mine = ok(await api.gql(AVATAR, { d: jpg }, kofi().access_token)).uploadAvatar;
  assert.match(mine.avatar.url, /\/files\/private\?token=/);
  const img = await sharp(Buffer.from(await (await fetch(mine.avatar.url)).arrayBuffer())).metadata();
  assert.deepEqual([img.width, img.height], [256, 256]);

  const other = await api.gql(AVATAR, { id: acme.staff[1].user.id, d: jpg }, kofi().access_token);
  assert.match(other.errors[0].message, /only change your own/);
  ok(await api.gql(AVATAR, { id: acme.staff[1].user.id, d: jpg }, hr()));
});

test("profiles: personal details only for the person and HR; job details only HR changes", async () => {
  const UPDATE = `mutation ($id: ID, $dob: String, $phone: String, $title: String) {
    updateProfile(user_id: $id, date_of_birth: $dob, personal_phone: $phone, job_title: $title) { profile { date_of_birth personal_phone job_title } }
  }`;
  const mine = ok(await api.gql(UPDATE, { dob: "1994-03-06", phone: "+233 24 123 4567" }, kofi().access_token));
  assert.equal(mine.updateProfile.profile.personal_phone, "+233 24 123 4567");

  const title = await api.gql(UPDATE, { title: "CEO" }, kofi().access_token);
  assert.match(title.errors[0].message, /permission to change job details/);
  ok(await api.gql(UPDATE, { id: kofi().user.id, title: "Accountant" }, hr()));

  const bad = await api.gql(UPDATE, { dob: "2020-31-31", phone: "call me" }, kofi().access_token);
  assert.deepEqual(fields(bad), ["date_of_birth", "personal_phone"]);

  const VIEW = `query ($id: ID!) { person(id: $id) { full_name job { job_title } profile { personal_phone } emergency_contacts { name } } }`;
  const colleague = ok(await api.gql(VIEW, { id: kofi().user.id }, acme.staff[1].access_token)).person;
  assert.deepEqual(colleague, { full_name: "Kofi Mensah", job: { job_title: "Accountant" }, profile: null, emergency_contacts: null });
  const asHr = ok(await api.gql(VIEW, { id: kofi().user.id }, hr())).person;
  assert.equal(asHr.profile.personal_phone, "+233 24 123 4567");
});

test("emergency contacts: the first is main; deleting the main passes it on", async () => {
  const ADD = `mutation ($n: String!, $p: Boolean) { addEmergencyContact(name: $n, relationship: "Sister", phone: "0244000000", is_primary: $p) { id is_primary } }`;
  const a = ok(await api.gql(ADD, { n: "Abena" }, kofi().access_token)).addEmergencyContact;
  const b = ok(await api.gql(ADD, { n: "Esi", p: true }, kofi().access_token)).addEmergencyContact;
  assert.equal(a.is_primary, true);
  assert.equal(b.is_primary, true);
  const list = async () => ok(await api.gql(`{ me { emergency_contacts { name is_primary } } }`, {}, kofi().access_token)).me.emergency_contacts;
  assert.deepEqual(await list(), [{ name: "Esi", is_primary: true }, { name: "Abena", is_primary: false }]);
  ok(await api.gql(`mutation ($id: ID!) { deleteEmergencyContact(id: $id) }`, { id: b.id }, kofi().access_token));
  assert.deepEqual(await list(), [{ name: "Abena", is_primary: true }]);
  const nosy = await api.gql(`mutation ($id: ID!) { deleteEmergencyContact(id: $id) }`, { id: a.id }, acme.staff[1].access_token);
  assert.match(nosy.errors[0].message, /not found/);
});

test("departments: a tree, leads, main departments and who manages whom", async () => {
  const CREATE = `mutation ($n: String!, $p: ID) { createDepartment(name: $n, parent_id: $p) { id } }`;
  const ops = ok(await api.gql(CREATE, { n: "Operations" }, hr())).createDepartment.id;
  const finance = ok(await api.gql(CREATE, { n: "Finance", p: ops }, hr())).createDepartment.id;
  const dup = await api.gql(CREATE, { n: "finance", p: ops }, hr());
  assert.match(dup.errors[0].message, /already a Finance there/);
  const loop = await api.gql(`mutation ($id: ID!, $p: ID) { updateDepartment(id: $id, parent_id: $p) { id } }`, { id: ops, p: finance }, hr());
  assert.match(loop.errors[0].message, /can't go under itself/);

  const [k, e, y] = acme.staff.map((s) => s.user.id);
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: ops, u: acme.owner.user.id }, hr()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: finance, u: e }, hr()));
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: finance, u: [k, y] }, hr()));

  const MANAGER = `query ($id: ID!) { person(id: $id) { manager { first_name } departments { department { name } is_lead is_primary } } }`;
  const kofiView = ok(await api.gql(MANAGER, { id: k }, hr())).person;
  assert.equal(kofiView.manager.first_name, "Efua");
  assert.deepEqual(kofiView.departments, [{ department: { name: "Finance" }, is_lead: false, is_primary: true }]);
  // Efua leads Finance, so her manager is the lead of Operations above it
  assert.equal(ok(await api.gql(MANAGER, { id: e }, hr())).person.manager.first_name, "Ama");
  assert.equal(ok(await api.gql(MANAGER, { id: acme.owner.user.id }, hr())).person.manager, null);

  const people = ok(await api.gql(`query ($d: ID) { people(department_id: $d) { total items { first_name } } }`, { d: ops }, hr())).people;
  assert.equal(people.total, 4);

  const blocked = await api.gql(`mutation ($id: ID!) { deleteDepartment(id: $id) }`, { id: ops }, hr());
  assert.match(blocked.errors[0].message, /Move or delete the departments under Operations/);
  ok(await api.gql(`mutation ($id: ID!) { deleteDepartment(id: $id) }`, { id: finance }, hr()));
  assert.equal(ok(await api.gql(MANAGER, { id: k }, hr())).person.departments.length, 0);

  const staff = await api.gql(CREATE, { n: "Shadow IT" }, kofi().access_token);
  assert.match(staff.errors[0].message, /permission to change departments/);
});

test("another company's people and departments can't be reached by id", async () => {
  const dept = ok(await api.gql(`mutation { createDepartment(name: "Bolt Fleet") { id } }`, {}, bolt.owner.access_token)).createDepartment.id;
  const boltStaff = bolt.staff[0].user.id;

  assert.equal(ok(await api.gql(`query ($id: ID!) { person(id: $id) { id } }`, { id: boltStaff }, hr())).person, null);
  assert.equal(ok(await api.gql(`query ($id: ID!) { department(id: $id) { id } }`, { id: dept }, hr())).department, null);
  const add = await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: dept, u: [kofi().user.id] }, hr());
  assert.match(add.errors[0].message, /Department not found/);
  const own = ok(await api.gql(`mutation { createDepartment(name: "Sales") { id } }`, {}, hr())).createDepartment.id;
  const steal = await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: own, u: [boltStaff] }, hr());
  assert.match(steal.errors[0].message, /aren't in the company/);
  const edit = await api.gql(`mutation ($id: ID!) { updateProfile(user_id: $id, job_title: "Hacked") { id } }`, { id: boltStaff }, hr());
  assert.match(edit.errors[0].message, /Person not found/);
  const all = ok(await api.gql(`{ people(limit: 200) { items { id } } departments { id } }`, {}, hr()));
  assert.ok(!all.people.items.some((p) => p.id === boltStaff));
  assert.ok(!all.departments.some((d) => d.id === dept));
});

test("the directory: employees see active colleagues; search covers names, numbers and titles", async () => {
  const off = acme.staff[2].user.id;
  ok(await api.gql(`mutation ($id: ID!) { setUserStatus(user_id: $id, status: "disabled") { id } }`, { id: off }, hr()));
  const asStaff = ok(await api.gql(`{ people { items { id status } } }`, {}, kofi().access_token)).people.items;
  assert.ok(asStaff.every((p) => p.status === "active") && !asStaff.some((p) => p.id === off));
  const asHr = ok(await api.gql(`{ people(status: "disabled") { items { id } } }`, {}, hr())).people.items;
  assert.deepEqual(asHr.map((p) => p.id), [off]);

  const search = async (q) => ok(await api.gql(`query ($q: String) { people(search: $q) { items { first_name } } }`, { q }, hr())).people.items.map((p) => p.first_name);
  assert.deepEqual(await search("kofi mens"), ["Kofi"]);
  assert.deepEqual(await search("accountant"), ["Kofi"]);
  assert.deepEqual(await search("%"), []);
  ok(await api.gql(`mutation ($id: ID!) { setUserStatus(user_id: $id, status: "active") { id } }`, { id: off }, hr()));
});

test("celebrations: upcoming birthdays (no year) and work anniversaries, if the company shows them", async () => {
  const moment = require("moment");
  const inDays = (n, yearsAgo) => moment().add(n, "days").subtract(yearsAgo, "years").format("YYYY-MM-DD");
  ok(await api.gql(`mutation ($id: ID!, $v: String) { updateProfile(user_id: $id, date_of_birth: $v) { id } }`, { id: acme.staff[1].user.id, v: inDays(3, 30) }, hr()));
  ok(await api.gql(`mutation ($id: ID!, $v: String) { updateProfile(user_id: $id, start_date: $v) { id } }`, { id: acme.staff[2].user.id, v: inDays(0, 5) }, hr()));
  ok(await api.gql(`mutation ($id: ID!, $v: String) { updateProfile(user_id: $id, start_date: $v) { id } }`, { id: acme.owner.user.id, v: inDays(40, 2) }, hr()));

  const list = async () => ok(await api.gql(`{ celebrations { kind years date user { first_name } } }`, {}, kofi().access_token)).celebrations;
  const items = await list();
  assert.deepEqual(items.map((c) => [c.user.first_name, c.kind, c.years]), [["Yaw", "anniversary", 5], ["Efua", "birthday", null]]);
  ok(await api.gql(`mutation { updateCompany(input: { show_birthdays: false }) { id } }`, {}, hr()));
  assert.deepEqual((await list()).map((c) => c.kind), ["anniversary"]);
});

test("an invite can put the person straight into a department, as their main one", async () => {
  const dept = ok(await api.gql(`mutation { createDepartment(name: "Invite Desk") { id } }`, {}, hr())).createDepartment.id;
  const INV = `mutation ($i: [InviteInput!]!) { inviteUsers(invites: $i) { id roles { key } } }`;
  const email = `desk-${Date.now()}@example.com`;
  const [person] = ok(await api.gql(INV, { i: [{ email, first_name: "Desk", last_name: "Hire", role_ids: [(await api.gql(`{ roles { id } }`, {}, hr())).data.roles[0].id], department_id: dept }] }, hr())).inviteUsers;
  assert.deepEqual(person.roles, [{ key: "hr_admin" }]);
  const got = ok(await api.gql(`query ($id: ID!) { person(id: $id) { departments { department { name } is_primary } } }`, { id: person.id }, hr()));
  assert.deepEqual(got.person.departments, [{ department: { name: "Invite Desk" }, is_primary: true }]);

  // Another company's department isn't one of ours: refused, and no one is created
  const theirs = ok(await api.gql(`mutation { createDepartment(name: "Bolt Desk") { id } }`, {}, bolt.owner.access_token)).createDepartment.id;
  const other = `desk-other-${Date.now()}@example.com`;
  const res = await api.gql(INV, { i: [{ email: other, first_name: "No", last_name: "Way", department_id: theirs }] }, hr());
  assert.deepEqual(fields(res), ["invites.0.department_id"]);
  const [[{ n }]] = await sequelize.query(`SELECT count(*)::int AS n FROM users WHERE email = '${other}'`);
  assert.equal(n, 0);
});

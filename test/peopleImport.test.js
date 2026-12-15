const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff, waitForEmail } = require("./helpers");
const { sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");
const { outbox } = require("../src/helpers/email");
const { readDate, readPhone, readMoney } = require("../src/helpers/peopleImport");

let api;
let acme;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

const hr = () => acme.owner.access_token;
const IMPORT = `mutation ($rows: [PeopleImportRowInput!]!, $dry: Boolean, $links: Boolean) {
  importPeople(rows: $rows, dry_run: $dry, send_links: $links) {
    new_count existing_count error_count added departments_added links_sent
    rows { row status name email notes user_id errors { field message } } } }`;
// { key: value } per row → the mutation's rows, numbered from 2 (after the headings)
const rowsOf = (list) => list.map((values, i) => ({ row: i + 2, cells: Object.entries(values).map(([key, value]) => ({ key, value: `${value}` })) }));

const stamp = Date.now();
const kwame = {
  first_name: "Kwame",
  last_name: "Asante",
  email: `Kwame.Asante.${stamp}@example.com`,
  job_title: "Driver",
  department: "Operations",
  employment_type: "Full time",
  start_date: "15/01/2024",
  date_of_birth: "2 Sep 1990",
  gender: "M",
  marital_status: "Married",
  personal_phone: "241234567",
  national_id_number: "GHA-123456789-0",
  social_security_number: "C019009020011",
  tax_id: "P0012345678",
  emergency_name: "Abena Asante",
  emergency_relationship: "Sister",
  emergency_phone: "020 555 0123",
  salary: "GH₵2,500.00",
};
const adjoa = { first_name: "Adjoa", last_name: "Mensah", employee_number: "ops-7", department: "operations", salary: "1800", salary_from: "01/02/2024" };

test("values are read the way people type them", () => {
  const gh = { date_format: "DD/MM/YYYY" };
  assert.equal(readDate("15/01/2024", gh), "2024-01-15");
  assert.equal(readDate("2024-01-15", gh), "2024-01-15");
  assert.equal(readDate("15 Jan 2024", gh), "2024-01-15");
  assert.equal(readDate("01/15/2024", { date_format: "MM/DD/YYYY" }), "2024-01-15");
  assert.equal(readDate("31/02/2024", gh), null);
  assert.equal(readPhone("241234567"), "0241234567");
  assert.equal(readPhone("+233 24 123 4567"), "+233 24 123 4567");
  assert.equal(readMoney("GH₵2,500.50"), 2500.5);
  assert.ok(Number.isNaN(readMoney("about 2k")));
});

test("the preview checks every row and changes nothing", async () => {
  const owner = acme.owner.user;
  const res = ok(
    await api.gql(
      IMPORT,
      {
        rows: rowsOf([
          kwame,
          adjoa,
          { first_name: "Ama", last_name: "Again", email: owner.email.toUpperCase() },
          { first_name: "Twin", last_name: "Email", email: kwame.email },
          { first_name: "Bad", last_name: "Values", start_date: "next week", gender: "other", salary: "lots" },
          { first_name: "", last_name: "Nameless" },
        ]),
      },
      hr(),
    ),
  ).importPeople;
  assert.deepEqual(
    res.rows.map((r) => [r.row, r.status]),
    [[2, "new"], [3, "new"], [4, "existing"], [5, "error"], [6, "error"], [7, "error"]],
  );
  assert.deepEqual([res.new_count, res.existing_count, res.error_count, res.added], [2, 1, 3, 0]);
  assert.match(res.rows[0].notes.join(), /Adds the Operations department/);
  assert.match(res.rows[1].notes.join(), /No email/);
  assert.match(res.rows[2].notes[0], /Already in StaFlow as Ama/);
  assert.match(res.rows[3].errors[0].message, /also on row 2/);
  assert.deepEqual(res.rows[4].errors.map((e) => e.field), ["start_date", "gender", "salary"]);
  assert.match(res.rows[4].errors[0].message, /use a date like 31\/01\/2027/);
  assert.equal(res.rows[5].errors[0].message, "First name is required");

  const people = ok(await api.gql(`{ people(search: "Asante") { total } }`, {}, hr())).people;
  assert.equal(people.total, 0);
});

test("importing adds active staff with their details, salary and department; no one is emailed", async () => {
  const before = outbox.length;
  // A row with problems stops the import
  const bad = await api.gql(IMPORT, { rows: rowsOf([kwame, { first_name: "X" }]), dry: false }, hr());
  assert.match(bad.errors[0].message, /Some rows have problems/);

  const res = ok(await api.gql(IMPORT, { rows: rowsOf([kwame, adjoa]), dry: false }, hr())).importPeople;
  assert.deepEqual([res.added, res.departments_added, res.links_sent], [2, 1, 0]);
  const [k, a] = res.rows.map((r) => r.user_id);
  assert.ok(k && a);
  assert.equal(outbox.length, before);

  const PERSON = `query ($id: ID!) { person(id: $id) { email status signs_in employee_number
    job { job_title employment_type start_date } profile { date_of_birth gender marital_status personal_phone national_id_number }
    emergency_contacts { name relationship phone is_primary } departments { is_primary department { name } } } }`;
  const kp = ok(await api.gql(PERSON, { id: k }, hr())).person;
  assert.equal(kp.email, kwame.email.toLowerCase());
  assert.equal(kp.status, "active");
  assert.equal(kp.signs_in, false);
  assert.equal(kp.employee_number, "0003");
  assert.deepEqual(kp.job, { job_title: "Driver", employment_type: "full_time", start_date: "2024-01-15" });
  assert.deepEqual(kp.profile, { date_of_birth: "1990-09-02", gender: "male", marital_status: "married", personal_phone: "0241234567", national_id_number: "GHA-123456789-0" });
  assert.deepEqual(kp.emergency_contacts, [{ name: "Abena Asante", relationship: "Sister", phone: "020 555 0123", is_primary: true }]);
  assert.deepEqual(kp.departments, [{ is_primary: true, department: { name: "Operations" } }]);

  const ap = ok(await api.gql(PERSON, { id: a }, hr())).person;
  assert.equal(ap.email, null);
  assert.equal(ap.employee_number, "OPS-7");
  assert.equal(ap.departments[0].department.name, "Operations");

  const PAY = `query ($id: ID) { compensation(user_id: $id) { current { pay_rate currency pay_per effective_date change_reason } } }`;
  assert.deepEqual(ok(await api.gql(PAY, { id: k }, hr())).compensation.current, {
    pay_rate: 2500, currency: "GHS", pay_per: "month", effective_date: "2024-01-15", change_reason: "new_hire",
  });
  assert.equal(ok(await api.gql(PAY, { id: a }, hr())).compensation.current.effective_date, "2024-02-01");

  // Importing the same file again: everyone is skipped
  const again = await api.gql(IMPORT, { rows: rowsOf([kwame, adjoa]), dry: false }, hr());
  assert.match(again.errors[0].message, /already in StaFlow/);

  // Staff without a sign-in aren't on the attendance board
  const board = ok(await api.gql(`{ attendanceToday { people { user { id } } } }`, {}, hr())).attendanceToday;
  const ids = board.people.map((p) => p.user.id);
  assert.ok(!ids.includes(k) && !ids.includes(a));
  assert.ok(ids.includes(acme.staff[0].user.id));
});

test("a sign-in link turns an imported person into someone who signs in; no email means add one first", async () => {
  const email = `efua.${stamp}@example.com`;
  const res = ok(
    await api.gql(IMPORT, { rows: rowsOf([{ first_name: "Efua", last_name: "Owusu", email }, { first_name: "Yaw", last_name: "Darko" }]), dry: false, links: true }, hr()),
  ).importPeople;
  assert.equal(res.links_sent, 1);
  const [efua, yaw] = res.rows.map((r) => r.user_id);

  const mail = await waitForEmail(email, "invite");
  const token = mail.vars.button.url.split("/invite/").pop();
  const invitation = ok(await api.gql(`query ($t: String!) { invitation(token: $t) { email expired } }`, { t: token })).invitation;
  assert.deepEqual(invitation, { email, expired: false });
  const joined = ok(await api.gql(`mutation ($t: String!) { acceptInvite(token: $t, password: "Blue-Kettle-42") { user { id status signs_in } } }`, { t: token }));
  assert.deepEqual(joined.acceptInvite.user, { id: efua, status: "active", signs_in: true });

  // Yaw has no email: a link needs one, which HR can add while he can't sign in
  const RESEND = `mutation ($id: ID!) { resendInvite(user_id: $id) { id } }`;
  assert.match((await api.gql(RESEND, { id: yaw }, hr())).errors[0].message, /Add an email for Yaw first/);
  const yawEmail = `yaw.${stamp}@example.com`;
  ok(await api.gql(`mutation ($id: ID!, $e: String) { updatePerson(user_id: $id, email: $e) { email } }`, { id: yaw, e: yawEmail }, hr()));
  ok(await api.gql(RESEND, { id: yaw }, hr()));
  await waitForEmail(yawEmail, "invite");

  // Someone who signs in keeps their own email
  const locked = await api.gql(`mutation ($id: ID!) { updatePerson(user_id: $id, email: "x-${stamp}@example.com") { email } }`, { id: efua }, hr());
  assert.match(locked.errors[0].message, /only they can change it/);
});

test("only people who may add people can import, and each part needs its permission", async () => {
  const staff = acme.staff[0].access_token;
  const res = await api.gql(IMPORT, { rows: rowsOf([{ first_name: "A", last_name: "B" }]) }, staff);
  assert.match(res.errors[0].message, /permission/i);
  const cols = await api.gql(`{ peopleImportColumns { key } }`, {}, staff);
  assert.match(cols.errors[0].message, /permission/i);
  const list = ok(await api.gql(`{ peopleImportColumns { key label group required aliases } }`, {}, hr())).peopleImportColumns;
  assert.deepEqual(list.slice(0, 2).map((c) => [c.key, c.required]), [["first_name", true], ["last_name", true]]);
  assert.ok(list.find((c) => c.key === "national_id_number").aliases.includes("ghana card"));
});

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize } = require("../database/models");
const auth = require("../src/helpers/auth");

let api;
let acme;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const year = new Date().getFullYear();

const REPORT = `query ($k: String!, $f: String) { report(key: $k, from: $f) { rows summary { label value } charts { title kind format labels series { name data } } } }`;
const run = (key, token = owner(), from = `${year}-01-01`) => api.gql(REPORT, { k: key, f: from }, token);
const chartOf = (r, title) => r.charts.find((c) => c.title.startsWith(title));
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64");

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 3 });
});
beforeEach(() => auth.resetLimits());
after(async () => {
  await api.close();
  await sequelize.close();
});

test("the hiring report: applicants per opening, how far they got, where they came from", async () => {
  const design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  const job = ok(
    await api.gql(`mutation ($u: ID) { createJobVacancy(title: "Product Designer", unit_id: $u, description: "Design.", publish: true) { id } }`, { u: design.id }, owner()),
  ).createJobVacancy;
  const add = async (first, source) =>
    ok(
      await api.gql(
        `mutation ($v: ID!, $f: String!, $s: String!, $d: String!) { addJobApplication(job_vacancy_id: $v, first_name: $f, last_name: "Mensah", email: "${first.toLowerCase()}@example.com",
          phone: "0240000000", source: $s, cv_file_name: "cv.pdf", cv_file_type: "application/pdf", cv_data: $d) { id } }`,
        { v: job.id, f: first, s: source, d: PDF },
        owner(),
      ),
    ).addJobApplication.id;
  const move = (id, stage) => api.gql(`mutation ($id: ID!, $s: String!) { updateJobApplicationStage(id: $id, stage: $s, notify_applicant: false) { id } }`, { id, s: stage }, owner());
  const ama = await add("Ama", "referral");
  const kojo = await add("Kojo", "referral");
  await add("Esi", "email");
  ok(await move(ama, "interviewing"));
  ok(await move(ama, "hired"));
  ok(await move(kojo, "shortlisted"));
  ok(await move(kojo, "rejected"));

  const r = ok(await run("hiring")).report;
  const row = r.rows.find((x) => x.job === "Product Designer");
  assert.deepEqual(
    { department: row.department, status: row.status, applicants: row.applicants, interviewed: row.interviewed, offered: row.offered, hired: row.hired, rejected: row.rejected, in_progress: row.in_progress, days: row.days_to_hire },
    { department: "Design", status: "Open", applicants: 3, interviewed: 1, offered: 1, hired: 1, rejected: 1, in_progress: 1, days: 0 },
  );
  assert.equal(r.summary.find((s) => s.label === "Hired").value, "1");
  // Ama skipped ahead to hired: she counts at every stage on the way
  assert.deepEqual(chartOf(r, "How far applicants got").series[0].data, [3, 2, 2, 1, 1, 1]);
  const sources = chartOf(r, "Where applicants came from");
  assert.deepEqual([sources.kind, sources.labels, sources.series[0].data], ["hbar", ["Referral", "Email"], [2, 1]]);

  // Only for HR, and a department filter narrows it
  assert.match(err(await run("hiring", as(0))), /permission/);
  const other = ok(await api.gql(`mutation { createDepartment(name: "Sales") { id } }`, {}, owner())).createDepartment;
  const sales = ok(await api.gql(`query ($d: ID) { report(key: "hiring", department_id: $d) { rows charts { title } } }`, { d: other.id }, owner())).report;
  assert.deepEqual([sales.rows, sales.charts], [[], []]);
});

test("the performance report: every overall rating in order, scores by department", async () => {
  const design = ok(await api.gql(`query { departments { id name } }`, {}, owner())).departments.find((d) => d.name === "Design");
  ok(await api.gql(`mutation ($d: ID!, $u: [ID!]!) { addDepartmentMembers(department_id: $d, user_ids: $u) { id } }`, { d: design.id, u: [idOf(0), idOf(1)] }, owner()));
  ok(await api.gql(`mutation ($d: ID!, $u: ID) { setDepartmentLead(department_id: $d, user_id: $u) { id } }`, { d: design.id, u: idOf(0) }, owner()));
  const a = ok(
    await api.gql(
      `mutation ($i: CreatePerformanceAgreementInput!) { createPerformanceAgreement(input: $i) { id objectives { id } } }`,
      { i: { employee_id: idOf(1), period_year: year, objectives: [{ title: "Ship it", weight: 100 }] } },
      as(0),
    ),
  ).createPerformanceAgreement;
  ok(await api.gql(`mutation ($id: ID!) { sendPerformanceAgreement(id: $id) { status } }`, { id: a.id }, as(0)));
  ok(await api.gql(`mutation ($id: ID!) { respondToPerformanceAgreement(id: $id, accept: true) { status } }`, { id: a.id }, as(1)));
  const rate = (stage, token, rating) => api.gql(`mutation ($id: ID!, $s: String!, $r: Int) { rateObjective(id: $id, stage: $s, rating: $r) { id } }`, { id: a.objectives[0].id, s: stage, r: rating }, token);
  const submit = (stage, token) => api.gql(`mutation ($id: ID!, $s: String!) { submitPerformanceReview(id: $id, stage: $s) { id } }`, { id: a.id, s: stage }, token);
  for (const stage of ["initial", "final"]) {
    ok(await rate(stage, as(1), 4));
    ok(await submit(stage, as(1)));
    ok(await rate(stage, as(0), 4));
    ok(await submit(stage, as(0)));
  }

  const r = ok(await run("performance")).report;
  const bands = chartOf(r, "Overall ratings");
  assert.equal(bands.kind, "hbar");
  assert.equal(bands.labels[0], "Outstanding");
  assert.equal(bands.labels.length, 5, "every rating, even ones nobody has");
  assert.equal(bands.series[0].data.reduce((n, v) => n + v, 0), 1);
  const depts = chartOf(r, "Average score by department");
  assert.deepEqual([depts.format, depts.labels, depts.series[0].data], ["decimal", ["Design"], [4]]);
  assert.equal(chartOf(r, "Mid-year reviews done").format, "percent");
});

test("the overview: every report's headline numbers and first chart", async () => {
  const OVERVIEW = `query ($f: String) { reportsOverview(from: $f) { key title icon summary { label value } chart { title kind } } }`;
  const all = ok(await api.gql(OVERVIEW, { f: `${year}-01-01` }, owner())).reportsOverview;
  assert.deepEqual(all.map((r) => r.key), ["people", "headcount", "joiners_leavers", "time_off", "attendance", "pay", "performance", "hiring"]);
  assert.equal(all.find((r) => r.key === "hiring").chart.title, "How far applicants got");
  assert.ok(all.every((r) => r.summary.length));
  assert.match(err(await api.gql(OVERVIEW, {}, as(0))), /permission/);
});

test("a report as a PDF: the company's report, for HR only", async () => {
  const PDF_QUERY = `query ($k: String!) { reportPdf(key: $k) { filename content } }`;
  for (const key of ["people", "headcount", "performance", "hiring", "time_off"]) {
    const file = ok(await api.gql(PDF_QUERY, { k: key }, owner())).reportPdf;
    const bytes = Buffer.from(file.content, "base64");
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-", key);
    assert.match(file.filename, /\.pdf$/);
  }
  assert.match(err(await api.gql(PDF_QUERY, { k: "hiring" }, as(0))), /permission/);
});

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const moment = require("moment");
const { PDFDocument } = require("pdf-lib");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize } = require("../database/models");
const { outbox } = require("../src/helpers/email");
const { resetRateLimits } = require("../src/helpers/jobApplication");

let api;
let acme;
let other;
let design;
let pdf;
let vacancy;
let application;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const settle = () => new Promise((r) => setTimeout(r, 200));
const mailsTo = (to, key) => outbox.filter((m) => m.to === to && m.key === key);

// Acme: the owner (HR), Kofi (on the interview panel), Efua (nobody in hiring)
const owner = () => acme.owner.access_token;
const as = (i) => acme.staff[i].access_token;
const idOf = (i) => acme.staff[i].user.id;
const inDays = (n) => moment().add(n, "days").format("YYYY-MM-DD");

const VACANCY = `id title slug status share_url is_open department { id name } applications_count hired_count
  panel_member_ids is_panel_member questions { id label type required options } evaluation_form { id name }`;
const APPLICATION = `id full_name email stage source cv_file_name open_to_other_roles vacancy { id title }
  history { from_stage to_stage } answers { label text } notes { body }
  interviews { id status mode my_evaluation { id status score } }
  offers { id status letter_file_name } evaluations_count average_score onboarding { id }`;

const create = (vars, token = owner()) =>
  api.gql(
    `mutation ($t: String!, $u: ID, $d: String, $e: String, $p: Boolean) {
      createJobVacancy(title: $t, unit_id: $u, description: $d, employment_type: $e, publish: $p) { ${VACANCY} } }`,
    vars,
    token,
  );
const getApplication = (id, token = owner()) => api.gql(`query ($id: ID!) { jobApplication(id: $id) { ${APPLICATION} } }`, { id }, token);
const b64 = () => pdf.toString("base64");

const APPLY = `mutation ($s: String!, $f: String!, $l: String!, $e: String!, $p: String!, $n: String!, $ty: String!, $d: String!,
  $a: [JobApplicationAnswerInput!], $w: String, $o: Boolean) {
  applyForJobVacancy(slug: $s, first_name: $f, last_name: $l, email: $e, phone: $p, cv_file_name: $n, cv_file_type: $ty, cv_data: $d,
    answers: $a, website: $w, open_to_other_roles: $o) { success message } }`;
const apply = (vars) =>
  api.gql(APPLY, { f: "Abena", l: "Ofori", p: "+233 24 000 0000", n: "cv.pdf", ty: "application/pdf", d: b64(), ...vars });

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 2 });
  other = await companyWithStaff(api, { name: "Other", staff: 0 });
  design = ok(await api.gql(`mutation { createDepartment(name: "Design") { id } }`, {}, owner())).createDepartment;
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  pdf = Buffer.from(await doc.save());
});

after(async () => {
  await api.close();
  await sequelize.close();
});

test("a new company has the default evaluation form, which only HR sees", async () => {
  const forms = ok(await api.gql(`query { evaluationForms { id name is_default criteria { title weight } } }`, {}, owner())).evaluationForms;
  assert.equal(forms.length, 1);
  assert.equal(forms[0].name, "Standard interview evaluation");
  assert.deepEqual(forms[0].criteria.map((c) => c.weight), [20, 70, 10]);
  assert.match(err(await api.gql(`query { evaluationForms { id } }`, {}, as(1))), /Only HR/);
});

test("HR creates a draft opening and publishes it once it has a description", async () => {
  assert.match(err(await create({ t: "Designer" }, as(1))), /Only HR/);
  const draft = ok(await create({ t: "Product Designer", u: design.id, e: "full_time" })).createJobVacancy;
  assert.equal(draft.status, "draft");
  assert.equal(draft.department.name, "Design");
  assert.match(draft.slug, /^product-designer-[0-9a-f]{6}$/);

  assert.equal(err(await api.gql(`mutation ($id: ID!) { publishJobVacancy(id: $id) { id } }`, { id: draft.id }, owner())), "A job description is required to publish");
  ok(await api.gql(`mutation ($id: ID!) { updateJobVacancy(id: $id, description: "Design our product.", location: "Accra") { id } }`, { id: draft.id }, owner()));
  vacancy = ok(await api.gql(`mutation ($id: ID!) { publishJobVacancy(id: $id) { ${VACANCY} } }`, { id: draft.id }, owner())).publishJobVacancy;
  assert.equal(vacancy.status, "published");
  assert.equal(vacancy.is_open, true);
  assert.match(vacancy.share_url, new RegExp(`/careers/${vacancy.slug}$`));

  // Drafts can be deleted; published openings are closed instead
  const extra = ok(await create({ t: "Intern" })).createJobVacancy;
  assert.equal(ok(await api.gql(`mutation ($id: ID!) { deleteJobVacancy(id: $id) }`, { id: extra.id }, owner())).deleteJobVacancy, true);
  assert.match(err(await api.gql(`mutation ($id: ID!) { deleteJobVacancy(id: $id) }`, { id: vacancy.id }, owner())), /Only draft/);
});

test("HR adds extra questions to the application form", async () => {
  const saved = ok(
    await api.gql(
      `mutation ($id: ID!, $q: [JobVacancyQuestionInput!]!) { saveJobVacancyQuestions(job_vacancy_id: $id, questions: $q) { questions { id label type required } } }`,
      { id: vacancy.id, q: [{ label: "Years of experience", type: "number", required: true }] },
      owner(),
    ),
  ).saveJobVacancyQuestions;
  assert.equal(saved.questions.length, 1);
  vacancy.questions = saved.questions;
});

test("the careers page lists a company's open jobs without signing in, and only that company's", async () => {
  const q = `query ($c: String!) { openJobVacancies(company: $c) { total vacancies { slug title department } } }`;
  const list = ok(await api.gql(q, { c: acme.company.slug })).openJobVacancies;
  assert.equal(list.total, 1);
  assert.equal(list.vacancies[0].department, "Design");
  assert.equal(ok(await api.gql(q, { c: other.company.slug })).openJobVacancies.total, 0);
  assert.equal(ok(await api.gql(q, { c: "no-such-company" })).openJobVacancies.total, 0);

  const one = ok(
    await api.gql(`query ($s: String!) { openJobVacancy(slug: $s) { title questions { id label } company { name slug } } }`, { s: vacancy.slug }),
  ).openJobVacancy;
  assert.equal(one.title, "Product Designer");
  assert.equal(one.questions[0].label, "Years of experience");
  assert.equal(one.company.slug, acme.company.slug);
  assert.equal(ok(await api.gql(`query { openJobVacancy(slug: "nope") { title } }`)).openJobVacancy, null);
});

test("anyone can apply from the careers page; the candidate and hiring manager are emailed", async () => {
  resetRateLimits();
  const q = vacancy.questions[0].id;
  assert.equal(err(await apply({ s: vacancy.slug, e: "abena@example.com" })), '"Years of experience": this question is required');
  assert.equal(err(await apply({ s: vacancy.slug, e: "abena@example.com", d: "bm90IGEgcGRm", a: [{ question_id: q, value: "4" }] })) != null, true);

  const res = ok(await apply({ s: vacancy.slug, e: "Abena@Example.com", a: [{ question_id: q, value: "4" }], o: true })).applyForJobVacancy;
  assert.equal(res.success, true);
  await settle();
  assert.equal(mailsTo("abena@example.com", "jobApplicationReceived").length, 1);
  // No hiring manager: the person who created the opening hears about it
  assert.equal(mailsTo(acme.owner.user.email, "jobApplicationAlert").length, 1);

  assert.equal(err(await apply({ s: vacancy.slug, e: "abena@example.com", a: [{ question_id: q, value: "4" }] })), "You have already applied for this vacancy with this email");
  // The spam trap pretends to accept
  assert.equal(ok(await apply({ s: vacancy.slug, e: "bot@example.com", w: "http://spam" })).applyForJobVacancy.success, true);

  const list = ok(await api.gql(`query { jobApplications { total applications { id email stage source } } }`, {}, owner())).jobApplications;
  assert.equal(list.total, 1);
  assert.equal(list.applications[0].source, "careers_form");
  application = ok(await getApplication(list.applications[0].id)).jobApplication;
  assert.equal(application.stage, "submitted");
  assert.equal(application.cv_file_name, "cv.pdf");
  assert.deepEqual(application.answers, [{ label: "Years of experience", text: "4" }]);
  assert.equal(application.open_to_other_roles, true);
});

test("other companies and people outside hiring can't see candidates", async () => {
  assert.match(err(await api.gql(`query { jobApplications { total } }`, {}, as(1))), /Only HR and interview panel/);
  assert.match(err(await getApplication(application.id, other.owner.access_token)), /not found/);
  const counts = ok(await api.gql(`query { jobApplicationStageCounts { total stages { stage count } } }`, {}, owner())).jobApplicationStageCounts;
  assert.equal(counts.total, 1);
  assert.equal(counts.stages.find((s) => s.stage === "submitted").count, 1);
});

test("the interview panel sees candidates once shortlisted, and can add notes but not move them", async () => {
  ok(await api.gql(`mutation ($id: ID!, $p: [ID!]!) { setJobVacancyPanel(id: $id, panel_member_ids: $p) { id } }`, { id: vacancy.id, p: [idOf(0)] }, owner()));
  // Still submitted: the panel doesn't see them yet
  assert.match(err(await getApplication(application.id, as(0))), /don't have access/);

  const moved = ok(
    await api.gql(`mutation ($id: ID!) { updateJobApplicationStage(id: $id, stage: "shortlisted") { stage history { to_stage } } }`, { id: application.id }, owner()),
  ).updateJobApplicationStage;
  assert.equal(moved.stage, "shortlisted");
  await settle();
  assert.equal(mailsTo("abena@example.com", "jobApplicationShortlisted").length, 1);

  const seen = ok(await getApplication(application.id, as(0))).jobApplication;
  assert.equal(seen.stage, "shortlisted");
  const mine = ok(await api.gql(`query { jobVacancies(panel: true) { total vacancies { id is_panel_member } } }`, {}, as(0))).jobVacancies;
  assert.equal(mine.total, 1);
  assert.equal(mine.vacancies[0].is_panel_member, true);

  const file = ok(
    await api.gql(`query ($id: ID!) { jobApplicationFile(job_application_id: $id, kind: "cv") { name type size data } }`, { id: application.id }, as(0)),
  ).jobApplicationFile;
  assert.equal(file.type, "application/pdf");
  assert.equal(Buffer.from(file.data, "base64").length, pdf.length);

  ok(await api.gql(`mutation ($id: ID!) { addJobApplicationNote(job_application_id: $id, body: "Strong portfolio") { id } }`, { id: application.id }, as(0)));
  assert.match(err(await api.gql(`mutation ($id: ID!) { updateJobApplicationStage(id: $id, stage: "rejected") { id } }`, { id: application.id }, as(0))), /Only HR/);
  assert.match(err(await api.gql(`mutation ($id: ID!) { updateJobApplicationStage(id: $id, stage: "submitted") { id } }`, { id: application.id }, owner())), /back to submitted/);
});

test("HR schedules an interview, tells the panel, and the panel evaluates it", async () => {
  const at = moment().add(2, "days").hour(10).minute(0).second(0).millisecond(0);
  const scheduled = ok(
    await api.gql(
      `mutation ($id: ID!, $at: String!, $i: [ID!]) {
        scheduleJobApplicationInterview(job_application_id: $id, scheduled_at: $at, mode: "video", location: "https://meet.example.com/x", interviewer_ids: $i) { stage interviews { id status } } }`,
      { id: application.id, at: at.toISOString(), i: [idOf(0)] },
      owner(),
    ),
  ).scheduleJobApplicationInterview;
  assert.equal(scheduled.stage, "interviewing");
  const interviewId = scheduled.interviews[0].id;
  await settle();
  assert.equal(mailsTo("abena@example.com", "jobApplicationInterviewScheduled").length, 1);

  const notice = ok(
    await api.gql(
      `mutation ($id: ID!, $d: String!) { notifyJobVacancyPanel(job_vacancy_id: $id, session_date: $d, start_time: "09:00", end_time: "12:00") { id } }`,
      { id: vacancy.id, d: at.format("YYYY-MM-DD") },
      owner(),
    ),
  ).notifyJobVacancyPanel;
  assert.ok(notice.id);
  await settle();
  const invite = mailsTo(acme.staff[0].user.email, "jobPanelInvite");
  assert.equal(invite.length, 1);
  assert.match(invite[0].vars.candidates_html, /Abena Ofori/);

  const form = ok(await api.gql(`query { evaluationForms { criteria { id } } }`, {}, owner())).evaluationForms[0];
  const scores = form.criteria.map((c) => ({ criterion_id: c.id, score: 4 }));
  const S = `mutation ($id: ID!, $s: [EvaluationScoreInput!], $r: String, $go: Boolean) {
    saveJobApplicationEvaluation(interview_id: $id, scores: $s, recommendation: $r, submit: $go) { id status score } }`;
  assert.equal(err(await api.gql(S, { id: interviewId, s: scores, go: true }, as(0))), "Write a recommendation before submitting");
  const done = ok(await api.gql(S, { id: interviewId, s: scores, r: "Hire", go: true }, as(0))).saveJobApplicationEvaluation;
  assert.equal(done.status, "submitted");
  assert.equal(done.score, 80);
  assert.match(err(await api.gql(S, { id: interviewId, s: scores, go: true }, as(0))), /already submitted/);

  const compare = ok(
    await api.gql(`query ($id: ID!) { jobVacancyEvaluations(job_vacancy_id: $id) { application { id } summary { average_score count } } }`, { id: vacancy.id }, owner()),
  ).jobVacancyEvaluations;
  assert.equal(compare.length, 1);
  assert.equal(compare[0].summary.average_score, 80);
  assert.match(err(await api.gql(`query ($id: ID!) { jobVacancyEvaluations(job_vacancy_id: $id) { summary { count } } }`, { id: vacancy.id }, as(0))), /Only HR/);
});

test("HR sends an offer with its letter; once accepted, the candidate is hired and can be onboarded", async () => {
  const O = `mutation ($id: ID!, $a: Float!, $d: String!) { createJobApplicationOffer(job_application_id: $id, salary_amount: $a, start_date: $d) { offers { id status } } }`;
  const offer = ok(await api.gql(O, { id: application.id, a: 5000, d: inDays(30) }, owner())).createJobApplicationOffer.offers[0];
  assert.equal(offer.status, "draft");
  assert.match(err(await api.gql(O, { id: application.id, a: 5000, d: inDays(30) }, owner())), /already has an offer/);
  assert.equal(err(await api.gql(`mutation ($id: ID!) { sendJobApplicationOffer(id: $id) { id } }`, { id: offer.id }, owner())), "Upload the offer letter before sending the offer");

  const withLetter = ok(
    await api.gql(
      `mutation ($id: ID!, $n: String, $t: String, $d: String) { updateJobApplicationOffer(id: $id, letter_file_name: $n, letter_file_type: $t, letter_data: $d) { offers { letter_file_name } } }`,
      { id: offer.id, n: "offer.pdf", t: "application/pdf", d: b64() },
      owner(),
    ),
  ).updateJobApplicationOffer;
  assert.equal(withLetter.offers[0].letter_file_name, "offer.pdf");

  const sent = ok(await api.gql(`mutation ($id: ID!) { sendJobApplicationOffer(id: $id) { stage offers { status } } }`, { id: offer.id }, owner())).sendJobApplicationOffer;
  assert.equal(sent.stage, "offered");
  await settle();
  const mail = mailsTo("abena@example.com", "jobApplicationOffer");
  assert.equal(mail.length, 1);
  assert.equal(mail[0].attachments[0].filename, "offer.pdf");

  // Not hired yet, so not ready to onboard
  const START = `mutation ($i: StartOnboardingInput!) { startOnboarding(input: $i) { id } }`;
  const person = { first_name: "Abena", last_name: "Ofori", email: "abena@acme.example.com", personal_email: "abena@example.com", job_title: "Product Designer" };
  assert.equal(err(await api.gql(START, { i: { person, start_date: inDays(30), job_application_id: application.id } }, owner())), "Only hired candidates can be onboarded");

  const hired = ok(await api.gql(`mutation ($id: ID!) { respondToJobApplicationOffer(id: $id, response: "accepted") { stage } }`, { id: offer.id }, owner()))
    .respondToJobApplicationOffer;
  assert.equal(hired.stage, "hired");
  const counts = ok(await api.gql(`query ($id: ID!) { jobVacancy(id: $id) { hired_count } }`, { id: vacancy.id }, owner())).jobVacancy;
  assert.equal(counts.hired_count, 1);
  // Hired candidates leave the panel's view
  assert.match(err(await getApplication(application.id, as(0))), /don't have access/);

  const started = ok(await api.gql(START, { i: { person, start_date: inDays(30), job_application_id: application.id } }, owner())).startOnboarding;
  assert.equal(ok(await getApplication(application.id)).jobApplication.onboarding.id, started.id);
  assert.match(
    err(await api.gql(START, { i: { person: { ...person, email: "abena2@acme.example.com" }, start_date: inDays(30), job_application_id: application.id } }, owner())),
    /already been onboarded/,
  );
});

test("HR adds a referred candidate by hand and copies a candidate to another job", async () => {
  const second = ok(await create({ t: "UX Researcher", d: "Research.", p: true })).createJobVacancy;
  const added = ok(
    await api.gql(
      `mutation ($v: ID!, $d: String!) { addJobApplication(job_vacancy_id: $v, first_name: "Kwesi", last_name: "Appiah", email: "kwesi@example.com", phone: "0240000000",
        source: "referral", cv_file_name: "cv.pdf", cv_file_type: "application/pdf", cv_data: $d) { id source stage } }`,
      { v: vacancy.id, d: b64() },
      owner(),
    ),
  ).addJobApplication;
  assert.equal(added.source, "referral");

  assert.match(
    err(await api.gql(`mutation ($id: ID!, $v: ID!) { copyJobApplicationToVacancy(id: $id, job_vacancy_id: $v) { id } }`, { id: added.id, v: second.id }, owner())),
    /hasn't agreed/,
  );
  const copy = ok(
    await api.gql(`mutation ($id: ID!, $v: ID!) { copyJobApplicationToVacancy(id: $id, job_vacancy_id: $v, note: "Good fit") { id source stage cv_file_name notes { body } } }`, {
      id: application.id,
      v: second.id,
    }, owner()),
  ).copyJobApplicationToVacancy;
  assert.equal(copy.source, "other_job");
  assert.equal(copy.stage, "screening");
  assert.equal(copy.cv_file_name, "cv.pdf");
  assert.match(copy.notes[0].body, /Copied from their application for Product Designer: Good fit/);
});

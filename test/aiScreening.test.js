const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { PDFDocument, StandardFonts } = require("pdf-lib");
const { resetDb, startServer, companyWithStaff } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const { resetRateLimits } = require("../src/helpers/jobApplication");
const aiScreening = require("../src/helpers/aiScreening");

let api;
let acme;
let vacancy;
let cvPdf;
let blankPdf;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const staff = () => acme.staff[0].access_token;
const asAcme = (fn) => tenancy.runAs({ companyId: Number(acme.company.id) }, fn);

// A fake Claude: records each request and answers with `reply`
const calls = [];
const ANSWER = {
  score: 82,
  summary: "Five years of product design with a shipped design system.",
  requirements: [
    { requirement: "Figma", must_have: true, met: "yes", evidence: "Led the Figma design system" },
    { requirement: "Fintech experience", must_have: false, met: "unclear", evidence: "Not mentioned" },
  ],
  strengths: ["Design systems"],
  gaps: ["No fintech work mentioned"],
};
let reply;
const answer = (body = ANSWER, extra = {}) => ({
  model: "claude-opus-5-5",
  stop_reason: "end_turn",
  usage: { input_tokens: 3000, output_tokens: 900 },
  content: [{ type: "text", text: JSON.stringify(body) }],
  ...extra,
});

const SETTINGS = "available enabled consent_at consent_by { id } monthly_limit used_this_month model";
const SCREENING = "status score summary requirements { requirement must_have met evidence } strengths gaps cv_readable error requested_by { id }";
const screeningOf = async (id) => ok(await api.gql(`query ($id: ID!) { jobApplication(id: $id) { screening { ${SCREENING} } } }`, { id }, owner())).jobApplication.screening;
const setAi = (enabled, agree, token = owner()) =>
  api.gql(`mutation ($e: Boolean!, $a: Boolean) { setAiScreening(enabled: $e, agree: $a) { ${SETTINGS} } }`, { e: enabled, a: agree }, token);

async function cvWithText() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  [
    "Abena Ofori",
    "abena.ofori@example.com | +233 24 555 1234 | linkedin.com/in/abena-ofori",
    "Senior product designer, 2019 - 2024, Hubtel, Accra",
    "Led the Figma design system used by six product teams and 40 engineers.",
    "Ran user research with merchants across Ghana and shipped the new checkout.",
    "Mentored three junior designers and ran weekly design critiques.",
    "Education: BSc Computer Science, KNUST.",
  ].forEach((line, i) => page.drawText(line, { x: 40, y: 800 - i * 20, size: 11, font }));
  return Buffer.from(await doc.save());
}

let applicant = 0;
async function apply(cv = cvPdf) {
  resetRateLimits();
  applicant += 1;
  const res = ok(
    await api.gql(
      `mutation ($s: String!, $e: String!, $d: String!) { applyForJobVacancy(slug: $s, first_name: "Abena", last_name: "Ofori", email: $e,
        phone: "+233 24 555 1234", cv_file_name: "cv.pdf", cv_file_type: "application/pdf", cv_data: $d) { success } }`,
      { s: vacancy.slug, e: `abena${applicant}@example.com`, d: cv.toString("base64") },
    ),
  );
  assert.equal(res.applyForJobVacancy.success, true);
  await aiScreening.idle();
  return asAcme(() => models.JobApplication.findOne({ where: { email: `abena${applicant}@example.com` } }));
}

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 1 });
  vacancy = ok(
    await api.gql(
      `mutation { createJobVacancy(title: "Product Designer", description: "Design our payments app. Figma essential; fintech a plus.", employment_type: "full_time", publish: true) { id slug } }`,
      {},
      owner(),
    ),
  ).createJobVacancy;
  cvPdf = await cvWithText();
  const blank = await PDFDocument.create();
  blank.addPage([595, 842]);
  blankPdf = Buffer.from(await blank.save());
  aiScreening.setClient({
    beta: {
      messages: {
        create: async (params) => {
          calls.push(params);
          return reply(params);
        },
      },
    },
  });
});
// What the fake writes for a job with no requirements
const WRITTEN = { requirements: [{ text: "Figma", must_have: true }, { text: "Fintech experience", must_have: false }] };
const writing = (params) => params.system === aiScreening.REQUIREMENTS_INSTRUCTIONS;
beforeEach(() => {
  calls.length = 0;
  reply = (params) => (writing(params) ? answer(WRITTEN) : answer());
});
after(async () => {
  await aiScreening.idle();
  aiScreening.setClient(null);
  await api.close();
  await sequelize.close();
});

test("AI screening is off until HR turns it on and agrees to the terms; the careers form says when it's on", async () => {
  const notice = async () => ok(await api.gql(`query ($s: String!) { openJobVacancy(slug: $s) { ai_screening_notice } }`, { s: vacancy.slug })).openJobVacancy.ai_screening_notice;
  const settings = ok(await api.gql(`query { aiScreeningSettings { ${SETTINGS} } }`, {}, owner())).aiScreeningSettings;
  assert.equal(settings.enabled, false);
  assert.equal(settings.monthly_limit, 200);
  assert.equal(settings.model, "claude-opus-5-5");
  assert.equal(await notice(), false);

  // Off: a new application isn't checked
  const first = await apply();
  assert.equal(await screeningOf(first.id), null);
  assert.equal(calls.length, 0);

  assert.match(err(await api.gql(`query { aiScreeningSettings { enabled } }`, {}, staff())), /Only HR/);
  assert.match(err(await setAi(true, true, staff())), /Only HR/);
  assert.equal(err(await setAi(true)), "Agree to the terms to turn on AI screening");
  const on = ok(await setAi(true, true)).setAiScreening;
  assert.equal(on.enabled, true);
  assert.equal(on.consent_by.id, acme.owner.user.id);
  assert.ok(on.consent_at);
  assert.equal(await notice(), true);
});

test("HR sets what to check; a new application is checked by itself, without the applicant's name or contact details", async () => {
  const SAVE = `mutation ($id: ID!, $r: [ScreeningRequirementInput!]!) { saveJobVacancyScreeningRequirements(id: $id, requirements: $r) { screening_requirements { text must_have } } }`;
  assert.match(err(await api.gql(SAVE, { id: vacancy.id, r: [{ text: "x".repeat(301) }] }, owner())), /under 300/);
  assert.match(err(await api.gql(SAVE, { id: vacancy.id, r: [{ text: "Figma" }] }, staff())), /Only HR/);
  const saved = ok(await api.gql(SAVE, { id: vacancy.id, r: [{ text: "Figma", must_have: true }, { text: " " }, { text: "Fintech experience" }] }, owner()));
  assert.deepEqual(saved.saveJobVacancyScreeningRequirements.screening_requirements, [
    { text: "Figma", must_have: true },
    { text: "Fintech experience", must_have: false },
  ]);

  const application = await apply();
  assert.equal(calls.length, 1);
  const request = calls[0];
  assert.equal(request.model, "claude-opus-5-5");
  assert.equal(request.fallbacks, "default");
  assert.deepEqual(request.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(request.output_config.format.type, "json_schema");
  assert.equal(request.system, aiScreening.INSTRUCTIONS);
  const sent = request.messages[0].content;
  assert.match(sent, /- Figma \(must have\)/);
  assert.match(sent, /Led the Figma design system/);
  assert.match(sent, /2019 - 2024/, "dates aren't taken for phone numbers");
  assert.doesNotMatch(sent, /Abena|Ofori|example\.com|555 1234|linkedin/i);
  assert.match(sent, /\[name\]/);

  const screening = await screeningOf(application.id);
  assert.equal(screening.status, "done");
  assert.equal(screening.score, 82);
  assert.equal(screening.cv_readable, true);
  assert.equal(screening.requested_by, null);
  assert.deepEqual(screening.requirements[1], { requirement: "Fintech experience", must_have: false, met: "unclear", evidence: "Not mentioned" });
  assert.deepEqual(screening.gaps, ["No fintech work mentioned"]);
  // It never moves the candidate
  assert.equal((await asAcme(() => application.reload())).stage, "submitted");
});

test("a job with no requirements gets them written once from its description; HR's edits replace them", async () => {
  const REQS = `screening_requirements { text must_have } screening_requirements_by_ai`;
  const job = ok(
    await api.gql(
      `mutation { createJobVacancy(title: "Payments Designer", description: "Design our payments app. Figma essential; fintech a plus.", employment_type: "full_time", publish: true) { id slug ${REQS} } }`,
      {},
      owner(),
    ),
  ).createJobVacancy;
  assert.deepEqual(job.screening_requirements, []);
  assert.equal(job.screening_requirements_by_ai, false);

  const saved = vacancy;
  vacancy = job;
  try {
    const first = await apply();
    assert.equal(calls.length, 2, "writes the requirements, then checks");
    assert.equal(calls[0].system, aiScreening.REQUIREMENTS_INSTRUCTIONS);
    assert.equal(calls[0].output_config.effort, "low");
    assert.match(calls[0].messages[0].content, /Figma essential/);
    assert.match(calls[1].messages[0].content, /- Figma \(must have\)\n- Fintech experience/);
    assert.equal((await screeningOf(first.id)).status, "done");
    const after = ok(await api.gql(`query ($id: ID) { jobVacancy(id: $id) { ${REQS} } }`, { id: job.id }, owner())).jobVacancy;
    assert.deepEqual(after.screening_requirements, WRITTEN.requirements);
    assert.equal(after.screening_requirements_by_ai, true);

    // The next candidate uses the same list: one call
    calls.length = 0;
    await apply();
    assert.equal(calls.length, 1);
    assert.match(calls[0].messages[0].content, /- Figma \(must have\)/);

    // HR edits them: no longer the AI's
    const edited = ok(
      await api.gql(
        `mutation ($id: ID!, $r: [ScreeningRequirementInput!]!) { saveJobVacancyScreeningRequirements(id: $id, requirements: $r) { ${REQS} } }`,
        { id: job.id, r: [{ text: "Figma", must_have: true }] },
        owner(),
      ),
    ).saveJobVacancyScreeningRequirements;
    assert.equal(edited.screening_requirements_by_ai, false);

    // If writing them fails, the check still runs, picking requirements itself
    await asAcme(() => models.JobVacancy.update({ screening_requirements: [] }, { where: { id: job.id } }));
    calls.length = 0;
    reply = (params) => (writing(params) ? answer(WRITTEN, { stop_reason: "refusal", content: [] }) : answer());
    const third = await apply();
    assert.equal(calls.length, 2);
    assert.match(calls[1].messages[0].content, /None\. Use the description/);
    assert.equal((await screeningOf(third.id)).status, "done");
  } finally {
    vacancy = saved;
  }
});

test("a refusal or a broken answer fails with a message for HR; Re-check runs it again", async () => {
  reply = () => answer(ANSWER, { stop_reason: "refusal", content: [] });
  const application = await apply();
  let screening = await screeningOf(application.id);
  assert.equal(screening.status, "failed");
  assert.match(screening.error, /declined/);

  reply = () => ({ ...answer(), content: [{ type: "text", text: "not json" }] });
  const RECHECK = `mutation ($id: ID!) { screenJobApplication(id: $id) { ${SCREENING} } }`;
  assert.match(err(await api.gql(RECHECK, { id: application.id }, staff())), /Only HR/);
  assert.match(ok(await api.gql(RECHECK, { id: application.id }, owner())).screenJobApplication.error, /couldn't be read/);

  // Out-of-range scores and unknown values are tidied
  reply = () => answer({ ...ANSWER, score: 140, requirements: [{ requirement: "Figma", must_have: true, met: "maybe", evidence: "?" }] });
  const again = ok(await api.gql(RECHECK, { id: application.id }, owner())).screenJobApplication;
  assert.equal(again.status, "done");
  assert.equal(again.score, 100);
  assert.equal(again.requirements[0].met, "unclear");
  assert.equal(again.requested_by.id, acme.owner.user.id);
  screening = await screeningOf(application.id);
  assert.equal(screening.score, 100, "the newest check is shown");
});

test("a CV with no text isn't sent and doesn't count towards the month", async () => {
  const before = ok(await api.gql(`query { aiScreeningSettings { used_this_month } }`, {}, owner())).aiScreeningSettings.used_this_month;
  const application = await apply(blankPdf);
  assert.equal(calls.length, 0);
  const screening = await screeningOf(application.id);
  assert.equal(screening.status, "failed");
  assert.equal(screening.cv_readable, false);
  assert.match(screening.error, /couldn't be read/);
  assert.equal(ok(await api.gql(`query { aiScreeningSettings { used_this_month } }`, {}, owner())).aiScreeningSettings.used_this_month, before);
});

test("Best match sorts by score; checking a job's unchecked candidates stops at the monthly allowance", async () => {
  // A low match, then the list by best match
  reply = () => answer({ ...ANSWER, score: 30 });
  const low = await apply();
  const list = ok(
    await api.gql(`query ($v: ID) { jobApplications(job_vacancy_id: $v, sort: "best_match") { applications { id screening { score status } } } }`, { v: vacancy.id }, owner()),
  ).jobApplications.applications;
  const scores = list.map((a) => (a.screening?.status === "done" ? a.screening.score : null));
  const done = scores.filter((s) => s != null);
  assert.deepEqual(done, [...done].sort((a, b) => b - a));
  assert.equal(scores.indexOf(null) === -1 || scores.slice(scores.indexOf(null)).every((s) => s == null), true, "unchecked last");
  assert.ok(list.some((a) => a.id === `${low.id}`));

  // Check the rest: the first (applied while off) and the unreadable one
  const settings = ok(await api.gql(`query { aiScreeningSettings { used_this_month } }`, {}, owner())).aiScreeningSettings;
  const company = await asAcme(() => models.Company.findByPk(acme.company.id));
  await asAcme(() => company.update({ ai_screening_monthly_limit: settings.used_this_month + 1 }));
  calls.length = 0;
  const BULK = `mutation ($v: ID!) { screenJobApplications(job_vacancy_id: $v) }`;
  assert.equal(ok(await api.gql(BULK, { v: vacancy.id }, owner())).screenJobApplications, 1);
  await aiScreening.idle();
  assert.equal(calls.length, 1);
  assert.match(err(await api.gql(BULK, { v: vacancy.id }, owner())), /used up/);

  // A new application past the allowance is paused, and Re-check refuses
  const paused = await apply();
  const screening = await screeningOf(paused.id);
  assert.equal(screening.status, "paused");
  assert.match(screening.error, /used up/);
  assert.match(err(await api.gql(`mutation ($id: ID!) { screenJobApplication(id: $id) { status } }`, { id: paused.id }, owner())), /used up/);
  await asAcme(() => company.update({ ai_screening_monthly_limit: null }));
});

test("turned off, nothing is checked and Re-check refuses", async () => {
  ok(await setAi(false));
  const application = await apply();
  assert.equal(await screeningOf(application.id), null);
  assert.match(err(await api.gql(`mutation ($id: ID!) { screenJobApplication(id: $id) { status } }`, { id: application.id }, owner())), /Turn on AI screening/);
  assert.equal(calls.length, 0);
});

test("with no Claude key on the server, AI screening is unavailable and can't be turned on, even where a company turned it on", async () => {
  ok(await setAi(true, true));
  const saved = { key: process.env.ANTHROPIC_API_KEY, token: process.env.ANTHROPIC_AUTH_TOKEN };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  aiScreening.setClient(null);
  try {
    const settings = ok(await api.gql(`query { aiScreeningSettings { ${SETTINGS} } }`, {}, owner())).aiScreeningSettings;
    assert.equal(settings.available, false);
    assert.equal(settings.enabled, false);
    const notice = ok(await api.gql(`query ($s: String!) { openJobVacancy(slug: $s) { ai_screening_notice } }`, { s: vacancy.slug })).openJobVacancy.ai_screening_notice;
    assert.equal(notice, false);

    const application = await apply();
    await aiScreening.idle();
    assert.equal(await screeningOf(application.id), null);
    assert.match(err(await api.gql(`mutation ($id: ID!) { screenJobApplication(id: $id) { status } }`, { id: application.id }, owner())), /Turn on AI screening/);
    assert.match(err(await api.gql(`mutation ($id: ID!) { screenJobApplications(job_vacancy_id: $id) }`, { id: vacancy.id }, owner())), /Turn on AI screening/);

    ok(await setAi(false));
    assert.equal(err(await setAi(true, true)), "AI screening isn't available yet");
  } finally {
    if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
    if (saved.token !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = saved.token;
  }
});

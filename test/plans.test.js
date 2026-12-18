const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { resetDb, startServer, companyWithStaff, waitForEmail, emailToken, unique } = require("./helpers");
const { models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const plans = require("../src/helpers/plans");

let api;
let acme;

const ok = (res) => {
  assert.equal(res.errors, undefined, JSON.stringify(res.errors));
  return res.data;
};
const err = (res) => res.errors?.[0]?.extensions?.fields?.[0]?.message ?? res.errors?.[0]?.message;
const owner = () => acme.owner.access_token;
const staff = () => acme.staff[0].access_token;

// What the StaFlow team does with scripts/plans.js
const setPlan = (plan, extra = {}) =>
  tenancy.runAs({ companyId: acme.company.id }, async () => {
    const c = await models.Company.findByPk(acme.company.id);
    await c.update({ plan, status: "active", ...extra });
  });

const PLAN = `companyPlan { plan { key minimum } current { key modules { key } } in_trial active_people billed_people monthly_amount requested_plan { key } }`;
const me = (token = owner()) => api.gql(`query { me { permissions } company { plan in_trial modules } ${PLAN} }`, {}, token);

before(async () => {
  await resetDb();
  api = await startServer();
  acme = await companyWithStaff(api, { name: "Acme", staff: 2 });
});

after(async () => {
  await api.close();
});

test("the plans: prices, what each opens, and the first 20 people included", async () => {
  const list = ok(await api.gql(`query { plans { key name price minimum included_people modules { key } } }`)).plans;
  assert.deepEqual(
    list.map((p) => [p.key, p.price, p.minimum, p.modules.length]),
    [
      ["starter", 15, 300, 4],
      ["growth", 30, 600, 8],
      ["complete", 45, 900, 13],
    ],
  );
  assert.ok(list.every((p) => p.included_people === 20));
  // Under 20 people pays for 20; above that, each person
  assert.deepEqual(plans.monthlyCost("starter", 5), { billed_people: 20, amount: 300 });
  assert.deepEqual(plans.monthlyCost("complete", 34), { billed_people: 34, amount: 1530 });
});

test("a new company has every module during its 30-day trial", async () => {
  const data = ok(await me());
  assert.equal(data.company.in_trial, true);
  assert.equal(data.company.plan, "complete");
  assert.equal(data.company.modules.length, plans.MODULE_KEYS.length);
  assert.equal(data.companyPlan.plan.key, "starter", "what it pays for after the trial");
  const company = await tenancy.runAs({ companyId: acme.company.id }, () => models.Company.findByPk(acme.company.id));
  const days = Math.round((company.trial_ends_at - Date.now()) / 86400000);
  assert.equal(days, 30);
});

test("on Starter, the other modules' fields refuse and their permissions go", async () => {
  // A job made during the trial, published on the careers page
  const job = ok(
    await api.gql(
      `mutation { createJobVacancy(title: "Designer", description: "Design things", employment_type: "full_time", publish: true) { id slug } }`,
      {},
      owner(),
    ),
  ).createJobVacancy;

  await setPlan("starter");
  const data = ok(await me());
  assert.equal(data.company.plan, "starter");
  assert.deepEqual(data.company.modules, ["people", "time_off", "documents", "announcements"]);
  assert.ok(!data.me.permissions.includes("hiring.manage"));
  assert.ok(!data.me.permissions.includes("signing.send"));
  assert.ok(data.me.permissions.includes("timeoff.settings"));
  assert.ok(data.me.permissions.includes("people.invite"));
  // 3 people: billed for the 20 included
  assert.equal(data.companyPlan.active_people, 3);
  assert.equal(data.companyPlan.billed_people, 20);
  assert.equal(data.companyPlan.monthly_amount, 300);

  assert.equal(err(await api.gql(`query { jobVacancies { total } }`, {}, owner())), "Hiring and careers site isn't part of your company's StaFlow plan");
  assert.match(err(await api.gql(`query { surveys(scope: "mine") { id } }`, {}, staff())), /Surveys isn't part/);
  assert.match(err(await api.gql(`query { myOnboarding { id } }`, {}, staff())), /Onboarding and offboarding isn't part/);
  assert.match(err(await api.gql(`query { signingToDoCount }`, {}, staff())), /Documents to sign isn't part/);
  // Starter's own modules still work
  ok(await api.gql(`query { timeOffTypes { id } }`, {}, staff()));
  ok(await api.gql(`query { unreadAnnouncements }`, {}, staff()));
  ok(await api.gql(`query { documentsToReadCount }`, {}, staff()));

  // The careers page closes; the job and its data stay
  const open = ok(await api.gql(`query ($c: String!) { openJobVacancies(company: $c) { total } }`, { c: acme.company.slug })).openJobVacancies;
  assert.equal(open.total, 0);
  assert.equal(ok(await api.gql(`query ($s: String!) { openJobVacancy(slug: $s) { title } }`, { s: job.slug })).openJobVacancy, null);
  const applied = await api.gql(
    `mutation ($s: String!) { applyForJobVacancy(slug: $s, first_name: "Esi", last_name: "Ofori", email: "esi@example.com", phone: "0200000000") { id } }`,
    { s: job.slug },
  );
  assert.ok(applied.errors);

  // Back on Complete, it's all there again
  await setPlan("complete");
  assert.equal(ok(await api.gql(`query { jobVacancies { total } }`, {}, owner())).jobVacancies.total, 1);
  assert.equal(ok(await api.gql(`query ($c: String!) { openJobVacancies(company: $c) { total } }`, { c: acme.company.slug })).openJobVacancies.total, 1);
});

test("Growth adds attendance, onboarding, signing and reports, not hiring", async () => {
  await setPlan("growth");
  const data = ok(await me());
  assert.deepEqual(data.company.modules, ["people", "time_off", "attendance", "documents", "announcements", "joining", "signing", "reports"]);
  assert.equal(data.companyPlan.monthly_amount, 600);
  ok(await api.gql(`query { signingToDoCount }`, {}, staff()));
  ok(await api.gql(`query { reports { key } }`, {}, owner()));
  assert.match(err(await api.gql(`query { performanceYears }`, {}, owner())), /Performance isn't part/);
});

test("asking for another plan: owner or company settings only, and the StaFlow team is told", async () => {
  await setPlan("starter");
  const ask = (plan, token = owner()) => api.gql(`mutation ($p: String!) { requestPlanChange(plan: $p) { requested_plan { key } } }`, { p: plan }, token);
  assert.equal(err(await ask("complete", staff())), "You don't have permission to change the company's plan");
  assert.equal(err(await ask("gold")), "Choose a plan");
  assert.equal(err(await ask("starter")), "That's already your plan");

  assert.equal(ok(await ask("complete")).requestPlanChange.requested_plan.key, "complete");
  const mail = await waitForEmail(process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app", "planRequest");
  assert.match(mail.subject, /asked to move to Complete/);
  assert.match(mail.html, /would cost: GH₵900 a month/);
  // Staff don't see the cost
  const theirs = ok(await me(staff())).companyPlan;
  assert.equal(theirs.monthly_amount, null);
  assert.equal(theirs.requested_plan.key, "complete");
});

test("every API field belongs to the module its name says", () => {
  const dir = path.join(__dirname, "../src/schema/internal");
  const names = ["queries", "mutations"].flatMap((d) =>
    fs
      .readdirSync(path.join(dir, d))
      .filter((f) => f !== "index.js")
      .map((f) => f.replace(/\.js$/, "")),
  );
  const expect = {
    joining: ["myOnboarding", "startOffboarding", "onboardingSigningTemplates", "resendOnboardingTaskDocument"],
    signing: ["mySignature", "sendSigningRequest", "outsideSigning", "signingToDoCount"],
    hiring: ["jobVacancies", "applyForJobVacancy", "saveEvaluationForm", "evaluationOptions", "aiScreeningSettings", "setAiScreening", "screenJobApplication", "screenJobApplications", "saveJobVacancyScreeningRequirements"],
    performance: ["companyValues", "improvementPlans", "rateObjective", "performanceSettings"],
    payroll: ["payrollPeople", "payrollCalculate", "payItems", "savePayItem", "setPayrollPayItem", "adminTaxTables"],
    pay: ["payOverview", "enrolInBenefit", "recordCompensation"],
    announcements: ["unreadAnnouncements", "publishAnnouncement"],
    surveys: ["respondToSurvey", "surveyResults"],
    reports: ["report", "reports", "reportsOverview", "reportPdf"],
    attendance: ["attendanceSettings", "clockIn", "clockOut", "myAttendance", "saveAttendanceSite"],
    time_off: ["whoIsOff", "requestTimeOff", "publicHolidays"],
    documents: ["documentsToReadCount", "allPersonalDocuments", "createDocumentFolder"],
    people: ["me", "company", "people", "inviteUsers", "requestUpload", "plans", "companyPlan", "requestPlanChange", "celebrations", "sendSupportRequest", "supportRequests", "handOffSession", "requestAddressChange", "addressCheck", "paymentDetails", "adminPaymentDetails", "adminSavePaymentDetails"],
  };
  for (const [module, fields] of Object.entries(expect)) {
    for (const f of fields) {
      assert.ok(names.includes(f), `${f} is an API field`);
      assert.equal(plans.moduleOfField(f), module, f);
    }
  }
  // Every module but people has fields, so each can be switched off
  const used = new Set(names.map(plans.moduleOfField));
  assert.deepEqual([...used].sort(), [...plans.MODULE_KEYS].sort());
});

test("the plan picked on the pricing page comes with the sign-up, for after the trial", async () => {
  const SIGN_UP = `mutation ($e: String!, $plan: String) {
    signUp(company_name: "Growthco", first_name: "Yaa", last_name: "Asantewaa", email: $e, password: "Correct-Horse-7", plan: $plan)
  }`;
  assert.equal(err(await api.gql(SIGN_UP, { e: `bad-${unique()}@example.com`, plan: "gold" })), "Choose a plan");

  const email = `growth-${unique()}@example.com`;
  ok(await api.gql(SIGN_UP, { e: email, plan: "growth" }));
  const token = await emailToken(email, "finishSignUp");
  const session = ok(await api.gql(`mutation ($t: String!) { finishSignUp(token: $t) { access_token } }`, { t: token })).finishSignUp;
  const data = ok(await me(session.access_token));
  assert.equal(data.company.in_trial, true);
  assert.equal(data.company.plan, "complete", "every module during the trial");
  assert.equal(data.companyPlan.plan.key, "growth", "then Growth");
});

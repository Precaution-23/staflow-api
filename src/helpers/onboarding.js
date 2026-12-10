const moment = require("moment");
const { Op } = require("sequelize");
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const auth = require("./auth");
const { sendInvite } = require("./invites");
const { assignEmployeeNumber } = require("./companies");
const { settlePrimary } = require("./departments");
const { managerOf } = require("./orgChart");
const { sendQuietly, webUrl, signInUrl, escapeHtml } = require("./email");

const { OnboardingTemplate, OnboardingTemplateTask, Onboarding, OnboardingTask, User, EmployeeProfile, Department, DepartmentMember, SigningRequest, Company } =
  models;

// Onboarding: checklists for new hires. See the onboarding migration for
// the tables.
//
// HR (onboarding.manage) keeps checklist templates and starts onboarding for
// a new hire: someone new (invited there and then, to their work email and
// a copy to their personal email) or someone already in StaFlow. The hire
// gets their own copy of the template's tasks, each given to a person and a
// date. Tasks with a signing template send it at once: a hire who hasn't
// joined yet signs through a private emailed link. Signed, the task ticks
// itself.
//
// Who sees what: HR everything; the hire and their manager the whole
// checklist; anyone else only the tasks given to them.
//
// Offboarding (kind "offboarding") is the same thing for someone leaving:
// HR (offboarding.manage) starts it for someone in StaFlow, with their last
// day as the date tasks count from, and "hire" meaning the person leaving.
// With disable_account, the daily run turns their account off after their
// last day.

const KINDS = ["onboarding", "offboarding"];
const LEAVE_REASONS = ["resignation", "termination", "retirement", "contract_end", "other"];
const permissionOf = (kind) => (kind === "offboarding" ? "offboarding.manage" : "onboarding.manage");
const checkKind = (kind) => {
  const k = kind ?? "onboarding";
  if (!KINDS.includes(k)) throw new Error(`kind must be ${KINDS.join(" or ")}`);
  return k;
};

const ASSIGNEES = ["hire", "manager", "hr", "person"];
const MAX_TASKS = 100;
const MAX_DAYS = 365;
const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const text = (v, max) => (blank(v) ? null : `${v}`.trim().substring(0, max));

// A company's today, YYYY-MM-DD
const todayIn = (company) => new Intl.DateTimeFormat("en-CA", { timeZone: company.timezone || "Africa/Accra" }).format(new Date());
const dayText = (d) => moment(d, "YYYY-MM-DD").format("ddd D MMM YYYY");
const addDays = (date, days) => moment(date, "YYYY-MM-DD").add(days, "days").format("YYYY-MM-DD");
const onboardingUrl = (id, kind = "onboarding") => webUrl(`/${kind}/${id}`);
const isOff = (o) => o?.kind === "offboarding";

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

// Checks a signing template a task sends: it must be fillable without
// choosing anyone (Employee, Manager and HR parts only)
async function checkSigningTemplate(id, field) {
  if (blank(id)) return null;
  const template = await SigningRequest.findByPk(id);
  const problem = require("./signing").autoSendProblem(template);
  if (problem) throw fail(field, problem);
  return template.id;
}

/**
 * A task as typed in: { title, description, assignee, assignee_user_id,
 * due_days, signing_template_id }. Returns the cleaned values.
 */
async function checkTask(input, i, { dueField = "due_days" } = {}) {
  const at = (f) => `tasks.${i}.${f}`;
  const title = text(input.title, 200);
  if (!title) throw fail(at("title"), `Task ${i + 1} needs a title`);
  const assignee = input.assignee ?? "hr";
  if (!ASSIGNEES.includes(assignee)) throw fail(at("assignee"), `"${title}": choose who does it`);
  let assigneeUserId = null;
  if (assignee === "person") {
    const user = blank(input.assignee_user_id) ? null : await User.findByPk(input.assignee_user_id);
    if (!user || user.status === "disabled") throw fail(at("assignee_user_id"), `"${title}": choose who does it`);
    assigneeUserId = user.id;
  }
  const values = {
    title,
    description: text(input.description, 2000),
    assignee,
    assignee_user_id: assigneeUserId,
    signing_template_id: await checkSigningTemplate(input.signing_template_id, at("signing_template_id")),
  };
  if (dueField === "due_days") {
    const days = Number(input.due_days ?? 0);
    if (!Number.isInteger(days) || Math.abs(days) > MAX_DAYS) throw fail(at("due_days"), `"${title}": use a number of days up to ${MAX_DAYS}`);
    values.due_days = days;
  }
  return values;
}

/**
 * Creates or replaces a template: { name, description, tasks } (tasks in
 * order; the whole list is saved each time).
 */
async function saveTemplate(template, input, kind = "onboarding") {
  const name = text(input.name, 150);
  if (!name) throw fail("name", "Give the checklist a name");
  const theKind = template?.kind ?? checkKind(kind);
  const clash = await OnboardingTemplate.findOne({
    where: {
      kind: theKind,
      [Op.and]: [sequelize.where(sequelize.fn("lower", sequelize.col("name")), name.toLowerCase())],
      ...(template ? { id: { [Op.ne]: template.id } } : {}),
    },
  });
  if (clash) throw fail("name", "There's already a checklist with this name");
  const tasks = input.tasks ?? [];
  if (tasks.length > MAX_TASKS) throw fail("tasks", `Keep it to ${MAX_TASKS} tasks`);
  const checked = [];
  for (const [i, t] of tasks.entries()) checked.push(await checkTask(t, i));

  return sequelize.transaction(async (transaction) => {
    const row = template
      ? await template.update({ name, description: text(input.description, 1000) }, { transaction })
      : await OnboardingTemplate.create({ name, description: text(input.description, 1000), kind: theKind }, { transaction });
    await OnboardingTemplateTask.destroy({ where: { template_id: row.id }, transaction });
    await OnboardingTemplateTask.bulkCreate(
      checked.map((t, position) => ({ ...t, position, template_id: row.id, company_id: tenancy.companyId() })),
      { transaction },
    );
    return row;
  });
}

// ---------------------------------------------------------------------------
// Who can see and do what
// ---------------------------------------------------------------------------

// HR for this kind: onboarding.manage or offboarding.manage
const manages = (ctx, kind = "onboarding") => ctx.can(permissionOf(kind));
const needManage = (ctx, kind, doing) => ctx.need(permissionOf(kind), doing);

// Checks HR may change this onboarding's (or task's) checklist; returns it
async function needFor(ctx, onboardingOrId, doing = "change checklists") {
  const onboarding = typeof onboardingOrId === "object" ? onboardingOrId : await Onboarding.findByPk(onboardingOrId);
  if (!onboarding) throw new Error("Not found");
  needManage(ctx, onboarding.kind, doing);
  return onboarding;
}

// The hire, their manager for it, and HR see the whole checklist
const seesAll = (ctx, onboarding) =>
  manages(ctx, onboarding.kind) || Number(onboarding.user_id) === Number(ctx.user.id) || Number(onboarding.manager_id) === Number(ctx.user.id);

async function openFor(ctx, id) {
  const onboarding = blank(id) ? null : await Onboarding.findByPk(id);
  if (!onboarding) throw new Error("Onboarding not found");
  if (seesAll(ctx, onboarding)) return onboarding;
  const mine = await OnboardingTask.count({ where: { onboarding_id: onboarding.id, assignee_user_id: ctx.user.id } });
  if (!mine) throw new Error("You don't have access to this onboarding");
  return onboarding;
}

// The tasks someone sees in an onboarding
async function tasksFor(ctx, onboarding) {
  const where = { onboarding_id: onboarding.id };
  if (!seesAll(ctx, onboarding)) where.assignee_user_id = ctx.user.id;
  return OnboardingTask.findAll({ where, order: [["position", "ASC"], ["id", "ASC"]] });
}

const mustBeActive = (onboarding) => {
  if (onboarding.status !== "active") throw new Error(`This ${onboarding.kind ?? "onboarding"} is ${onboarding.status}, so its tasks can't be changed`);
};

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

// A new person, invited as part of starting onboarding
async function checkNewPerson(p) {
  const first = text(p.first_name, 80);
  const last = text(p.last_name, 80);
  const email = `${p.email ?? ""}`.trim().toLowerCase();
  const personal = `${p.personal_email ?? ""}`.trim().toLowerCase() || null;
  const errors = [];
  if (!first) errors.push({ field: "person.first_name", message: "First name is required" });
  if (!last) errors.push({ field: "person.last_name", message: "Last name is required" });
  if (!auth.isEmail(email)) errors.push({ field: "person.email", message: "Enter the work email they'll sign in with" });
  else if (await auth.findAccount(email)) errors.push({ field: "person.email", message: `${email} already has a StaFlow account` });
  if (personal && !auth.isEmail(personal)) errors.push({ field: "person.personal_email", message: "Check the personal email" });
  let departmentId = null;
  if (!blank(p.department_id)) {
    const department = await Department.findByPk(p.department_id);
    if (!department) errors.push({ field: "person.department_id", message: "Choose a department from the list" });
    else departmentId = department.id;
  }
  if (errors.length) throw new RequestError(errors);
  return { first_name: first, last_name: last, email, personal_email: personal, job_title: text(p.job_title, 150), department_id: departmentId };
}

/**
 * Starts onboarding. input: { user_id } or { person: { first_name,
 * last_name, email, personal_email, job_title, department_id } }, plus
 * start_date, template_id (optional: an empty checklist) and manager_id
 * (optional: their department's lead). Returns the onboarding.
 */
async function startOnboarding(ctx, input) {
  if (!moment(`${input.start_date ?? ""}`, "YYYY-MM-DD", true).isValid()) throw fail("start_date", "Choose their start date");
  const startDate = input.start_date;

  let existing = null;
  let person = null;
  if (!blank(input.user_id)) {
    existing = await User.findByPk(input.user_id);
    if (!existing) throw fail("user_id", "Choose someone from the list");
    if (existing.status === "disabled") throw fail("user_id", `${existing.fullName()}'s account is turned off`);
    const busy = await Onboarding.findOne({ where: { user_id: existing.id, status: "active" } });
    if (busy) throw fail("user_id", `${existing.fullName()} is already being onboarded`);
  } else if (input.person) {
    person = await checkNewPerson(input.person);
  } else {
    throw fail("user_id", "Choose who you're onboarding");
  }

  // From Hiring: a hired candidate, onboarded once
  let application = null;
  if (!blank(input.job_application_id)) {
    application = await models.JobApplication.findByPk(input.job_application_id);
    if (!application) throw fail("job_application_id", "Candidate not found");
    if (application.stage !== "hired") throw fail("job_application_id", "Only hired candidates can be onboarded");
    if (await Onboarding.findOne({ where: { job_application_id: application.id } })) {
      throw fail("job_application_id", `${application.first_name} ${application.last_name} has already been onboarded`);
    }
  }

  const template = blank(input.template_id) ? null : await OnboardingTemplate.findByPk(input.template_id);
  if (!blank(input.template_id) && !template) throw fail("template_id", "Choose a checklist from the list");
  const templateTasks = template
    ? await OnboardingTemplateTask.findAll({ where: { template_id: template.id }, order: [["position", "ASC"], ["id", "ASC"]] })
    : [];

  let chosenManager = null;
  if (!blank(input.manager_id)) {
    chosenManager = await User.findByPk(input.manager_id);
    if (!chosenManager || chosenManager.status !== "active") throw fail("manager_id", "Choose a manager who has joined StaFlow");
    if (existing && chosenManager.id === existing.id) throw fail("manager_id", "Someone can't be their own manager");
  }

  const { onboarding, hire } = await sequelize.transaction(async (transaction) => {
    let user = existing;
    if (!user) {
      user = await User.create(
        { email: person.email, first_name: person.first_name, last_name: person.last_name, status: "invited" },
        { transaction },
      );
      await assignEmployeeNumber(user, transaction);
      if (person.department_id) {
        await DepartmentMember.create({ department_id: person.department_id, user_id: user.id }, { transaction });
        await settlePrimary(user.id, transaction);
      }
    }
    const profile = (await EmployeeProfile.findOne({ where: { user_id: user.id }, transaction })) ?? EmployeeProfile.build({ user_id: user.id });
    profile.start_date = startDate;
    if (person?.job_title) profile.job_title = person.job_title;
    if (person?.personal_email) profile.personal_email = person.personal_email;
    await profile.save({ transaction });

    const managerId = chosenManager?.id ?? null;
    const created = await Onboarding.create(
      {
        user_id: user.id,
        template_id: template?.id ?? null,
        template_name: template?.name ?? null,
        start_date: startDate,
        manager_id: managerId,
        started_by: ctx.user.id,
        job_application_id: application?.id ?? null,
      },
      { transaction },
    );
    return { onboarding: created, hire: user };
  });

  // Their manager: the one chosen, else their department's lead (worked out
  // once their department is in)
  if (!onboarding.manager_id) {
    const lead = await managerOf(hire.id);
    if (lead) await onboarding.update({ manager_id: lead });
  }

  const companyId = tenancy.companyId();
  const assigneeOf = (t) => resolveAssignee(t, onboarding, ctx.user.id);
  await OnboardingTask.bulkCreate(
    templateTasks.map((t, position) => ({
      company_id: companyId,
      onboarding_id: onboarding.id,
      position,
      title: t.title,
      description: t.description,
      assignee: t.assignee,
      assignee_user_id: assigneeOf(t),
      signing_template_id: t.signing_template_id,
      due_date: addDays(startDate, t.due_days),
    })),
  );

  if (!existing) {
    const profile = await EmployeeProfile.findOne({ where: { user_id: hire.id } });
    await sendInvite(hire, ctx.company, ctx.user, { alsoTo: profile?.personal_email });
  }
  const tasks = await OnboardingTask.findAll({ where: { onboarding_id: onboarding.id }, order: [["position", "ASC"], ["id", "ASC"]] });
  for (const t of tasks.filter((x) => x.signing_template_id)) await sendTaskDocument(ctx, onboarding, t, hire);
  await tellAssignees(ctx, onboarding, hire, tasks);
  return onboarding;
}

// Who does a task: the hire, their manager (else whoever started it), whoever
// started it, or the person chosen (else whoever started it)
function resolveAssignee(task, onboarding, starterId) {
  if (task.assignee === "hire") return onboarding.user_id;
  if (task.assignee === "manager") return onboarding.manager_id ?? starterId;
  if (task.assignee === "person") return task.assignee_user_id ?? starterId;
  return starterId;
}

// ---------------------------------------------------------------------------
// Documents to sign
// ---------------------------------------------------------------------------

/**
 * Sends a task's signing template: the hire fills in the Employee part,
 * their manager the Manager part, whoever started the onboarding the HR
 * part. A problem is kept on the task (document_error) for HR to see,
 * rather than stopping the onboarding.
 */
async function sendTaskDocument(ctx, onboarding, task, hire = null) {
  const signing = require("./signing");
  try {
    const template = await SigningRequest.findByPk(task.signing_template_id);
    if (!template) throw new Error("Its signing template has been deleted");
    const person = hire ?? (await User.findByPk(onboarding.user_id));
    const profile = await EmployeeProfile.findOne({ where: { user_id: person.id } });
    const manager = onboarding.manager_id ? await User.findByPk(onboarding.manager_id) : null;
    const hr = (onboarding.started_by && (await User.findByPk(onboarding.started_by))) || ctx.user;
    const today = todayIn(ctx.company);
    const request = await signing.sendFromTemplate(ctx, template, {
      title: `${template.title} — ${person.fullName()}`,
      people: {
        employee: { user: person, email: profile?.personal_email },
        manager: manager ? { user: manager } : null,
        hr: hr ? { user: hr } : null,
      },
      dueDate: task.due_date && task.due_date >= today ? task.due_date : null,
    });
    await task.update({ signing_request_id: request.id, document_error: null });
  } catch (e) {
    await task.update({ document_error: `${e.message}`.substring(0, 500) });
  }
  return task;
}

/**
 * Sends a task's document again, after it was declined, cancelled or
 * couldn't be sent. HR only.
 */
async function resendTaskDocument(ctx, task) {
  const onboarding = await Onboarding.findByPk(task.onboarding_id);
  mustBeActive(onboarding);
  if (!task.signing_template_id) throw new Error("This task has no document to sign");
  if (task.done_at) throw new Error("This task is already done");
  if (task.signing_request_id) {
    const current = await SigningRequest.findByPk(task.signing_request_id);
    if (current?.status === "sent") throw new Error("Its document is still out for signing");
  }
  return sendTaskDocument(ctx, onboarding, task);
}

// Called when a document finishes: ticks the task it was sent for
async function documentCompleted(company, request) {
  const tasks = await OnboardingTask.findAll({ where: { signing_request_id: request.id, done_at: null } });
  for (const t of tasks) {
    await t.update({ done_at: new Date(), done_by: null });
    await finishIfDone(company, await Onboarding.findByPk(t.onboarding_id));
  }
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/**
 * Ticks or unticks a task. Whoever it's given to, or HR. A task with a
 * document ticks itself when it's signed; HR can tick it by hand (signed
 * on paper, say).
 */
async function setTaskDone(ctx, task, done) {
  const onboarding = await Onboarding.findByPk(task.onboarding_id);
  mustBeActive(onboarding);
  const mine = Number(task.assignee_user_id) === Number(ctx.user.id);
  if (!mine && !manages(ctx, onboarding.kind)) throw new Error("This task isn't yours");
  if (task.signing_template_id && !manages(ctx, onboarding.kind)) throw new Error("This task ticks itself once its document is signed");
  await task.update(done ? { done_at: task.done_at ?? new Date(), done_by: task.done_at ? task.done_by : ctx.user.id } : { done_at: null, done_by: null });
  if (done) await finishIfDone(ctx.company, onboarding);
  return task;
}

// Every task done: the onboarding is complete; whoever started it hears
async function finishIfDone(company, onboarding) {
  if (!onboarding || onboarding.status !== "active") return onboarding;
  const open = await OnboardingTask.count({ where: { onboarding_id: onboarding.id, done_at: null } });
  const total = await OnboardingTask.count({ where: { onboarding_id: onboarding.id } });
  if (open || !total) return onboarding;
  await onboarding.update({ status: "completed", completed_at: new Date() });
  const [starter, hire] = await Promise.all([
    onboarding.started_by ? User.findByPk(onboarding.started_by) : null,
    User.findByPk(onboarding.user_id),
  ]);
  if (starter?.status === "active") {
    sendQuietly(company, starter.email, isOff(onboarding) ? "offboardingComplete" : "onboardingComplete", {
      first_name: starter.first_name,
      hire: hire.fullName(),
      button: { label: "See it", url: onboardingUrl(onboarding.id, onboarding.kind) },
    });
  }
  return onboarding;
}

/**
 * Adds a task to one hire's checklist: { title, description,
 * assignee_user_id, due_date, signing_template_id }. A document is sent at
 * once. HR only.
 */
async function addTask(ctx, onboarding, input) {
  mustBeActive(onboarding);
  const values = await checkPerHire(onboarding, input);
  const position = (await OnboardingTask.max("position", { where: { onboarding_id: onboarding.id } })) ?? -1;
  const signingTemplateId = await checkSigningTemplate(input.signing_template_id, "signing_template_id");
  const task = await OnboardingTask.create({ ...values, onboarding_id: onboarding.id, position: position + 1, signing_template_id: signingTemplateId });
  if (signingTemplateId) await sendTaskDocument(ctx, onboarding, task);
  return task;
}

// A task on one hire's checklist: who does it is a person; its kind follows
async function checkPerHire(onboarding, input) {
  const title = text(input.title, 200);
  if (!title) throw fail("title", "Give the task a title");
  const user = blank(input.assignee_user_id) ? null : await User.findByPk(input.assignee_user_id);
  if (!user || user.status === "disabled") throw fail("assignee_user_id", "Choose who does it");
  if (!blank(input.due_date) && !moment(`${input.due_date}`, "YYYY-MM-DD", true).isValid()) throw fail("due_date", "Choose a date");
  const kind =
    user.id === Number(onboarding.user_id) ? "hire" : user.id === Number(onboarding.manager_id) ? "manager" : user.id === Number(onboarding.started_by) ? "hr" : "person";
  return {
    title,
    description: text(input.description, 2000),
    assignee: kind,
    assignee_user_id: user.id,
    due_date: blank(input.due_date) ? null : input.due_date,
  };
}

async function updateTask(ctx, task, input) {
  const onboarding = await Onboarding.findByPk(task.onboarding_id);
  mustBeActive(onboarding);
  const values = await checkPerHire(onboarding, { ...task.get({ plain: true }), ...input });
  const moved = values.assignee_user_id !== task.assignee_user_id;
  await task.update({ ...values, ...(moved ? { overdue_reminded_at: null } : {}) });
  return task;
}

async function deleteTask(ctx, task) {
  const onboarding = await Onboarding.findByPk(task.onboarding_id);
  mustBeActive(onboarding);
  await task.destroy();
  await finishIfDone(ctx.company, onboarding);
  return true;
}

// ids: every task of the onboarding, in the new order
async function reorderTasks(onboarding, ids) {
  mustBeActive(onboarding);
  const tasks = await OnboardingTask.findAll({ where: { onboarding_id: onboarding.id } });
  const given = (ids || []).map(String);
  if (given.length !== tasks.length || !tasks.every((t) => given.includes(String(t.id)))) {
    throw new Error("The list has changed. Reload and try again.");
  }
  await sequelize.transaction(async (transaction) => {
    for (const t of tasks) await t.update({ position: given.indexOf(String(t.id)) }, { transaction });
  });
  return onboarding;
}

/**
 * Reminds whoever a task is given to: for a document, everyone who still
 * has to sign it. Returns how many were emailed.
 */
async function remindTask(ctx, task) {
  const onboarding = await Onboarding.findByPk(task.onboarding_id);
  mustBeActive(onboarding);
  if (task.done_at) throw new Error("This task is already done");
  if (task.signing_request_id) {
    const request = await SigningRequest.findByPk(task.signing_request_id);
    if (request?.status === "sent") return require("./signing").remindSigners(ctx, request);
  }
  const [user, hire] = await Promise.all([User.findByPk(task.assignee_user_id), User.findByPk(onboarding.user_id)]);
  if (!user || user.status !== "active") throw new Error(`${user ? user.fullName() : "They"} can't sign in yet, so can't be reminded`);
  sendQuietly(ctx.company, user.email, isOff(onboarding) ? "offboardingTaskReminder" : "onboardingTaskReminder", {
    first_name: user.first_name,
    sender: ctx.user.fullName(),
    hire: hire.fullName(),
    task: task.title,
    due_text: task.due_date ? `, due ${dayText(task.due_date)}` : "",
    button: { label: "Open it", url: user.id === hire.id ? webUrl(`/${onboarding.kind}/mine`) : onboardingUrl(onboarding.id, onboarding.kind) },
  });
  return 1;
}

// ---------------------------------------------------------------------------
// Ending
// ---------------------------------------------------------------------------

/**
 * Cancels an onboarding and its documents still out for signing. With
 * cancelInvite, someone who never joined is removed too.
 */
async function cancelOnboarding(ctx, onboarding, { reason, cancelInvite = false }) {
  mustBeActive(onboarding);
  const tasks = await OnboardingTask.findAll({ where: { onboarding_id: onboarding.id, signing_request_id: { [Op.ne]: null } } });
  const signing = require("./signing");
  for (const t of tasks) {
    const request = await SigningRequest.findByPk(t.signing_request_id);
    if (request?.status === "sent") await signing.cancelRequest(ctx, request, "The onboarding was cancelled");
  }
  await onboarding.update({ status: "cancelled", cancelled_at: new Date(), cancel_reason: text(reason, 2000) });
  if (cancelInvite && !isOff(onboarding)) {
    const hire = await User.findByPk(onboarding.user_id);
    if (hire?.status === "invited") {
      if (!ctx.can("people.invite")) throw new Error("You don't have permission to cancel invitations");
      await hire.destroy();
      return null;
    }
  }
  return onboarding;
}

// HR marks it complete with tasks still open
async function completeOnboarding(ctx, onboarding) {
  mustBeActive(onboarding);
  return onboarding.update({ status: "completed", completed_at: new Date() });
}

// ---------------------------------------------------------------------------
// Offboarding
// ---------------------------------------------------------------------------

/**
 * Starts offboarding for someone in StaFlow. input: { user_id, last_day,
 * template_id (optional), manager_id (optional: their department's lead),
 * leave_reason, disable_account }. Tasks are due counting from their last
 * day. Returns the offboarding.
 */
async function startOffboarding(ctx, input) {
  if (!moment(`${input.last_day ?? ""}`, "YYYY-MM-DD", true).isValid()) throw fail("last_day", "Choose their last day");
  const lastDay = input.last_day;
  const leaver = blank(input.user_id) ? null : await User.findByPk(input.user_id);
  if (!leaver) throw fail("user_id", "Choose who's leaving");
  if (leaver.id === ctx.user.id) throw fail("user_id", "You can't offboard yourself");
  if (leaver.status === "disabled") throw fail("user_id", `${leaver.fullName()}'s account is already turned off`);
  if (leaver.status === "invited") throw fail("user_id", `${leaver.fullName()} hasn't joined yet: cancel their invitation instead`);
  if (await Onboarding.findOne({ where: { user_id: leaver.id, kind: "offboarding", status: "active" } })) {
    throw fail("user_id", `${leaver.fullName()} is already being offboarded`);
  }
  const disable = input.disable_account !== false;
  if (disable && leaver.is_owner) throw fail("disable_account", "The owner's account can't be turned off. Transfer ownership first, or keep their account on.");
  if (disable && !ctx.can("people.status")) throw fail("disable_account", "You don't have permission to turn accounts off");
  const reason = blank(input.leave_reason) ? null : `${input.leave_reason}`;
  if (reason && !LEAVE_REASONS.includes(reason)) throw fail("leave_reason", "Choose why they're leaving");

  const template = blank(input.template_id) ? null : await OnboardingTemplate.findOne({ where: { id: input.template_id, kind: "offboarding" } });
  if (!blank(input.template_id) && !template) throw fail("template_id", "Choose a checklist from the list");
  const templateTasks = template
    ? await OnboardingTemplateTask.findAll({ where: { template_id: template.id }, order: [["position", "ASC"], ["id", "ASC"]] })
    : [];

  let managerId = null;
  if (!blank(input.manager_id)) {
    const manager = await User.findByPk(input.manager_id);
    if (!manager || manager.status !== "active") throw fail("manager_id", "Choose a manager who has joined StaFlow");
    if (manager.id === leaver.id) throw fail("manager_id", "Someone can't be their own manager");
    managerId = manager.id;
  } else {
    const lead = await managerOf(leaver.id);
    managerId = lead && Number(lead) !== Number(leaver.id) ? lead : null;
  }

  const offboarding = await Onboarding.create({
    kind: "offboarding",
    user_id: leaver.id,
    template_id: template?.id ?? null,
    template_name: template?.name ?? null,
    start_date: lastDay,
    manager_id: managerId,
    started_by: ctx.user.id,
    leave_reason: reason,
    disable_account: disable,
  });

  const companyId = tenancy.companyId();
  await OnboardingTask.bulkCreate(
    templateTasks.map((t, position) => ({
      company_id: companyId,
      onboarding_id: offboarding.id,
      position,
      title: t.title,
      description: t.description,
      assignee: t.assignee,
      assignee_user_id: resolveAssignee(t, offboarding, ctx.user.id),
      signing_template_id: t.signing_template_id,
      due_date: addDays(lastDay, t.due_days),
    })),
  );
  const tasks = await OnboardingTask.findAll({ where: { onboarding_id: offboarding.id }, order: [["position", "ASC"], ["id", "ASC"]] });
  for (const t of tasks.filter((x) => x.signing_template_id)) await sendTaskDocument(ctx, offboarding, t, leaver);
  await tellAssignees(ctx, offboarding, leaver, tasks);
  return offboarding;
}

/**
 * Turns off the account of someone whose offboarding asked for it: they're
 * signed out and can't sign in. Whoever started the offboarding hears.
 * Returns true if it was turned off now.
 */
async function closeAccount(company, offboarding) {
  const user = await User.findByPk(offboarding.user_id);
  if (!user || user.is_owner) return false;
  const now = new Date();
  if (user.status !== "disabled") {
    await user.update({ status: "disabled" });
    await auth.retireTokens(user.id, ["refresh", "reset_password"]);
  }
  await offboarding.update({ account_disabled_at: now });
  const starter = offboarding.started_by ? await User.findByPk(offboarding.started_by) : null;
  if (starter?.status === "active") {
    sendQuietly(company, starter.email, "offboardingAccountClosed", {
      first_name: starter.first_name,
      hire: user.fullName(),
      last_day: dayText(offboarding.start_date),
      button: { label: "See their offboarding", url: onboardingUrl(offboarding.id, "offboarding") },
    });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

const taskList = (tasks) =>
  `<ul>${tasks
    .map((t) => `<li><strong>${escapeHtml(t.title)}</strong>${t.due_date ? ` — due ${escapeHtml(dayText(t.due_date))}` : ""}</li>`)
    .join("")}</ul>`;

// Everyone with tasks (not whoever started it, nor a new hire, who gets
// their invite) hears which are theirs. Someone leaving hears theirs too.
async function tellAssignees(ctx, onboarding, hire, tasks) {
  const off = isOff(onboarding);
  const byUser = new Map();
  for (const t of tasks) {
    const id = Number(t.assignee_user_id);
    if (!id || id === Number(ctx.user.id) || t.signing_template_id) continue;
    if (id === Number(hire.id) && !off) continue;
    byUser.set(id, [...(byUser.get(id) ?? []), t]);
  }
  for (const [id, list] of byUser) {
    const user = await User.findByPk(id);
    if (user?.status !== "active") continue;
    const leaver = off && user.id === hire.id;
    sendQuietly(ctx.company, user.email, leaver ? "offboardingYourTasks" : off ? "offboardingTasks" : "onboardingTasks", {
      first_name: user.first_name,
      starter: ctx.user.fullName(),
      hire: hire.fullName(),
      start: dayText(onboarding.start_date),
      count: list.length === 1 ? "1 task" : `${list.length} tasks`,
      tasks_html: taskList(list),
      button: { label: "See the checklist", url: leaver ? webUrl("/offboarding/mine") : onboardingUrl(onboarding.id, onboarding.kind) },
    });
  }
}

/**
 * Daily, for one company: the first-day email to new hires, and one email
 * when tasks become overdue. Returns counts.
 */
async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await Company.findByPk(companyId);

    // 👉 First day (sent up to 3 days late, if a run was missed)
    const starting = await Onboarding.findAll({
      where: { kind: "onboarding", status: "active", first_day_sent_at: null, start_date: { [Op.lte]: today, [Op.gte]: addDays(today, -3) } },
    });
    let firstDays = 0;
    for (const o of starting) {
      const hire = await User.findByPk(o.user_id);
      if (!hire || hire.status === "disabled") continue;
      const open = await OnboardingTask.findAll({
        where: { onboarding_id: o.id, assignee_user_id: hire.id, done_at: null },
        order: [["position", "ASC"]],
      });
      let join = "";
      if (hire.status === "invited") {
        const starter = (o.started_by && (await User.findByPk(o.started_by))) || null;
        if (starter) await sendInvite(hire, company, starter);
        join = `<p>You haven't joined StaFlow yet: we've sent you a new invitation to <strong>${escapeHtml(hire.email)}</strong>.</p>`;
      } else {
        join = `<p>Sign in to StaFlow at <a href="${escapeHtml(signInUrl(company))}">${escapeHtml(signInUrl(company))}</a> with ${escapeHtml(hire.email)}.</p>`;
      }
      sendQuietly(company, hire.email, "onboardingFirstDay", {
        first_name: hire.first_name,
        join_html: join,
        tasks_html: open.length ? `<p>Your onboarding tasks:</p>${taskList(open)}` : "",
        button: hire.status === "active" ? { label: "My onboarding", url: webUrl("/onboarding/mine") } : null,
      });
      await o.update({ first_day_sent_at: new Date() });
      firstDays += 1;
    }

    // 👉 Overdue: once per task, grouped per person. Documents have their
    // own reminders.
    const overdue = await OnboardingTask.findAll({
      where: { done_at: null, overdue_reminded_at: null, signing_template_id: null, due_date: { [Op.lt]: today }, assignee_user_id: { [Op.ne]: null } },
      include: [{ association: "onboarding", where: { status: "active" } }],
      order: [["due_date", "ASC"]],
    });
    const byUser = new Map();
    for (const t of overdue) byUser.set(t.assignee_user_id, [...(byUser.get(t.assignee_user_id) ?? []), t]);
    let reminded = 0;
    for (const [id, list] of byUser) {
      const user = await User.findByPk(id);
      if (user?.status !== "active") continue;
      sendQuietly(company, user.email, "onboardingOverdue", {
        first_name: user.first_name,
        tasks_html: taskList(list),
        button: { label: "See them", url: webUrl("/onboarding/tasks") },
      });
      for (const t of list) await t.update({ overdue_reminded_at: new Date() });
      reminded += 1;
    }

    // 👉 Offboarding: accounts turned off once the last day is over
    const closing = await Onboarding.findAll({
      where: {
        kind: "offboarding",
        status: { [Op.in]: ["active", "completed"] },
        disable_account: true,
        account_disabled_at: null,
        start_date: { [Op.lt]: today },
      },
    });
    let accountsClosed = 0;
    for (const o of closing) {
      if (await closeAccount(company, o)) accountsClosed += 1;
    }
    return { firstDays, reminded, accountsClosed };
  });
}

module.exports = {
  ASSIGNEES,
  KINDS,
  LEAVE_REASONS,
  permissionOf,
  checkKind,
  needManage,
  needFor,
  startOffboarding,
  closeAccount,
  todayIn,
  saveTemplate,
  manages,
  seesAll,
  openFor,
  tasksFor,
  startOnboarding,
  sendTaskDocument,
  resendTaskDocument,
  documentCompleted,
  setTaskDone,
  addTask,
  updateTask,
  deleteTask,
  reorderTasks,
  remindTask,
  cancelOnboarding,
  completeOnboarding,
  runDaily,
};

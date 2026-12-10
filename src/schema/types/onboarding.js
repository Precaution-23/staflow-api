const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../database/models");
const { UserType } = require("./people");
const o = require("../../helpers/onboarding");

const { User, SigningRequest, OnboardingTemplateTask, OnboardingTask, Onboarding } = models;

// Onboarding: checklist templates and each new hire's checklist

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => r[field]?.toISOString() ?? null });
const userOf = (field) => ({ type: UserType, resolve: (r) => (r[field] ? User.findByPk(r[field]) : null) });
const assigneeDoc = `${o.ASSIGNEES.join(" | ")}: the new hire, their manager, whoever started it, or someone chosen`;

const signingTemplateTitle = {
  type: GraphQLString,
  description: "The signing template it sends",
  resolve: async (r) => (r.signing_template_id ? (await SigningRequest.findByPk(r.signing_template_id))?.title ?? null : null),
};

// 👉 Templates

const OnboardingTemplateTaskType = new GraphQLObjectType({
  name: "OnboardingTemplateTask",
  fields: {
    id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    assignee: { type: nn(GraphQLString), description: assigneeDoc },
    assignee_user_id: { type: GraphQLID },
    assignee_user: userOf("assignee_user_id"),
    due_days: { type: nn(GraphQLInt), description: "Days from the start date; negative is before it" },
    signing_template_id: { type: GraphQLID },
    signing_template_title: signingTemplateTitle,
  },
});

const OnboardingTemplateType = new GraphQLObjectType({
  name: "OnboardingTemplate",
  fields: {
    id: { type: nn(GraphQLID) },
    name: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    kind: { type: nn(GraphQLString), description: "onboarding | offboarding" },
    tasks: {
      type: list(OnboardingTemplateTaskType),
      resolve: (r) => OnboardingTemplateTask.findAll({ where: { template_id: r.id }, order: [["position", "ASC"], ["id", "ASC"]] }),
    },
    task_count: { type: nn(GraphQLInt), resolve: (r) => OnboardingTemplateTask.count({ where: { template_id: r.id } }) },
    in_use: {
      type: nn(GraphQLInt),
      description: "Onboardings still going that started from it",
      resolve: (r) => Onboarding.count({ where: { template_id: r.id, status: "active" } }),
    },
    updatedAt: iso("updatedAt"),
  },
});

const OnboardingTemplateTaskInput = new GraphQLInputObjectType({
  name: "OnboardingTemplateTaskInput",
  fields: {
    title: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    assignee: { type: nn(GraphQLString), description: assigneeDoc },
    assignee_user_id: { type: GraphQLID, description: "For assignee person" },
    due_days: { type: GraphQLInt, description: "Days from the start date; negative is before it. Default 0" },
    signing_template_id: { type: GraphQLID, description: "A signing template with only Employee, Manager and HR parts" },
  },
});

const OnboardingTemplateInput = new GraphQLInputObjectType({
  name: "OnboardingTemplateInput",
  fields: {
    name: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    tasks: { type: new GraphQLList(nn(OnboardingTemplateTaskInput)), description: "In order; replaces the whole list" },
  },
});

const OnboardingSigningTemplateType = new GraphQLObjectType({
  name: "OnboardingSigningTemplate",
  description: "A signing template, and whether onboarding can send it",
  fields: {
    id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    problem: { type: GraphQLString, description: "Why it can't be used, or empty" },
  },
});

// 👉 A hire's onboarding

const OnboardingDocumentType = new GraphQLObjectType({
  name: "OnboardingDocument",
  description: "The document a task sent for signing",
  fields: {
    id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    status: { type: nn(GraphQLString), description: "sent | completed | declined | cancelled" },
    my_turn: {
      type: nn(GraphQLBoolean),
      description: "Whether the signed-in person has a part to sign in it now",
      async resolve(r, _, context) {
        const ctx = await context();
        if (r.status !== "sent") return false;
        return !!(await models.SigningSigner.count({ where: { request_id: r.id, user_id: ctx.user.id, status: "pending" } }));
      },
    },
  },
});

const OnboardingTaskType = new GraphQLObjectType({
  name: "OnboardingTask",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    onboarding_id: { type: nn(GraphQLID) },
    onboarding: { type: nn(OnboardingType), resolve: (r) => Onboarding.findByPk(r.onboarding_id) },
    title: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    assignee: { type: nn(GraphQLString), description: assigneeDoc },
    assignee_user_id: { type: GraphQLID },
    assignee_user: userOf("assignee_user_id"),
    due_date: { type: GraphQLString, description: "YYYY-MM-DD" },
    overdue: {
      type: nn(GraphQLBoolean),
      async resolve(r, _, context) {
        if (r.done_at || !r.due_date) return false;
        const ctx = await context();
        return r.due_date < o.todayIn(ctx.company);
      },
    },
    done: { type: nn(GraphQLBoolean), resolve: (r) => !!r.done_at },
    done_at: iso("done_at"),
    done_by: userOf("done_by"),
    signing_template_id: { type: GraphQLID },
    signing_template_title: signingTemplateTitle,
    document: {
      type: OnboardingDocumentType,
      resolve: (r) => (r.signing_request_id ? SigningRequest.findByPk(r.signing_request_id) : null),
    },
    document_error: { type: GraphQLString, description: "Why its document couldn't be sent" },
    can_tick: {
      type: nn(GraphQLBoolean),
      description: "Whether the signed-in person can tick or untick it",
      async resolve(r, _, context) {
        const ctx = await context();
        const onboarding = await Onboarding.findByPk(r.onboarding_id);
        if (o.manages(ctx, onboarding?.kind)) return true;
        return !r.signing_template_id && Number(r.assignee_user_id) === Number(ctx.user.id);
      },
    },
  }),
});

const counts = async (r) => {
  const tasks = await OnboardingTask.findAll({ where: { onboarding_id: r.id }, attributes: ["done_at", "due_date"], raw: true });
  return tasks;
};

const OnboardingType = new GraphQLObjectType({
  name: "Onboarding",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    kind: { type: nn(GraphQLString), description: "onboarding | offboarding" },
    user_id: { type: nn(GraphQLID) },
    user: { type: nn(UserType), resolve: (r) => User.findByPk(r.user_id) },
    template_name: { type: GraphQLString },
    start_date: { type: nn(GraphQLString), description: "YYYY-MM-DD: the first day (onboarding) or the last day (offboarding)" },
    leave_reason: { type: GraphQLString, description: `Offboarding: ${o.LEAVE_REASONS.join(" | ")}` },
    disable_account: { type: nn(GraphQLBoolean), description: "Offboarding: turn their account off after their last day" },
    account_disabled_at: iso("account_disabled_at"),
    manager: userOf("manager_id"),
    started_by: userOf("started_by"),
    status: { type: nn(GraphQLString), description: "active | completed | cancelled" },
    completed_at: iso("completed_at"),
    cancelled_at: iso("cancelled_at"),
    cancel_reason: { type: GraphQLString },
    createdAt: iso("createdAt"),
    tasks: {
      type: list(OnboardingTaskType),
      description: "HR, the hire and their manager see every task; anyone else only theirs",
      resolve: async (r, _, context) => o.tasksFor(await context(), r),
    },
    sees_all: { type: nn(GraphQLBoolean), resolve: async (r, _, context) => o.seesAll(await context(), r) },
    task_count: { type: nn(GraphQLInt), resolve: async (r) => (await counts(r)).length },
    done_count: { type: nn(GraphQLInt), resolve: async (r) => (await counts(r)).filter((t) => t.done_at).length },
    overdue_count: {
      type: nn(GraphQLInt),
      async resolve(r, _, context) {
        const today = o.todayIn((await context()).company);
        return (await counts(r)).filter((t) => !t.done_at && t.due_date && t.due_date < today).length;
      },
    },
  }),
});

const OnboardingsType = new GraphQLObjectType({
  name: "Onboardings",
  fields: { total: { type: nn(GraphQLInt) }, items: { type: list(OnboardingType) } },
});

const OnboardingPersonInput = new GraphQLInputObjectType({
  name: "OnboardingPersonInput",
  description: "Someone new, invited when onboarding starts",
  fields: {
    first_name: { type: nn(GraphQLString) },
    last_name: { type: nn(GraphQLString) },
    email: { type: nn(GraphQLString), description: "The work email they'll sign in with" },
    personal_email: { type: GraphQLString, description: "Gets a copy of the invitation, and documents to sign before they join" },
    job_title: { type: GraphQLString },
    department_id: { type: GraphQLID },
  },
});

const StartOnboardingInput = new GraphQLInputObjectType({
  name: "StartOnboardingInput",
  fields: {
    user_id: { type: GraphQLID, description: "Someone already in StaFlow; or give person" },
    person: { type: OnboardingPersonInput },
    start_date: { type: nn(GraphQLString), description: "YYYY-MM-DD" },
    template_id: { type: GraphQLID, description: "The checklist to start from; empty for none" },
    manager_id: { type: GraphQLID, description: "Empty: their department's lead" },
    job_application_id: { type: GraphQLID, description: "The hired candidate this onboarding is for, from Hiring" },
  },
});

const StartOffboardingInput = new GraphQLInputObjectType({
  name: "StartOffboardingInput",
  fields: {
    user_id: { type: nn(GraphQLID), description: "Who's leaving" },
    last_day: { type: nn(GraphQLString), description: "Their last working day, YYYY-MM-DD. Tasks are due counting from it" },
    template_id: { type: GraphQLID, description: "The offboarding checklist to start from; empty for none" },
    manager_id: { type: GraphQLID, description: "Empty: their department's lead" },
    leave_reason: { type: GraphQLString, description: o.LEAVE_REASONS.join(" | ") },
    disable_account: { type: GraphQLBoolean, description: "Turn their account off after their last day. Default true; needs people.status" },
  },
});

const OnboardingTaskInput = new GraphQLInputObjectType({
  name: "OnboardingTaskInput",
  fields: {
    title: { type: GraphQLString },
    description: { type: GraphQLString },
    assignee_user_id: { type: GraphQLID },
    due_date: { type: GraphQLString, description: "YYYY-MM-DD, or empty" },
    signing_template_id: { type: GraphQLID, description: "New tasks only: sends it now" },
  },
});

module.exports = {
  OnboardingTemplateType,
  OnboardingTemplateInput,
  OnboardingSigningTemplateType,
  OnboardingType,
  OnboardingsType,
  OnboardingTaskType,
  StartOnboardingInput,
  StartOffboardingInput,
  OnboardingTaskInput,
};

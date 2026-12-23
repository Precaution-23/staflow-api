const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLFloat, GraphQLString, GraphQLList, GraphQLBoolean } = require("graphql");
const { models } = require("../../../database/models");
const { UserType } = require("./people");
const p = require("../../helpers/performance");
const attachments = require("../../helpers/performanceAttachments");

const { User, CompanyValue, PerformanceAgreement, PerformanceObjective, PerformanceAgreementValue, ImprovementPlanGoal, ImprovementPlanReview } = models;

// Performance: agreements with objectives and reviews, improvement plans,
// and the company's scale

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });
const userOf = (field) => ({ type: UserType, resolve: (r) => (r[field] ? User.findByPk(r[field]) : null) });

// 👉 Files attached to reviews and check-ins (helpers/performanceAttachments.js)

const PerformanceAttachmentType = new GraphQLObjectType({
  name: "PerformanceAttachment",
  description: "A file attached to a performance review or an improvement plan check-in",
  fields: {
    id: { type: nn(GraphQLID) },
    stage: { type: GraphQLString, description: "initial | final (agreement reviews)" },
    side: { type: GraphQLString, description: "employee | manager: whose review it's in" },
    objective_id: { type: GraphQLID, description: "The objective it supports, if tagged" },
    name: { type: nn(GraphQLString) },
    content_type: { type: nn(GraphQLString) },
    size: { type: nn(GraphQLInt), description: "Bytes" },
    url: { type: GraphQLString, description: "A link that works for 15 minutes" },
    uploaded_by_name: { type: GraphQLString },
    created_at: { type: nn(GraphQLString) },
    can_remove: { type: nn(GraphQLBoolean), description: "Yours, and your review is still open" },
  },
});

// 👉 Settings

const PerformanceRatingType = new GraphQLObjectType({
  name: "PerformanceRating",
  fields: { value: { type: nn(GraphQLInt) }, label: { type: nn(GraphQLString) } },
});

const PerformanceBandType = new GraphQLObjectType({
  name: "PerformanceBand",
  description: "An overall rating: final scores from min to max fall in it",
  fields: { label: { type: nn(GraphQLString) }, min: { type: nn(GraphQLFloat) }, max: { type: nn(GraphQLFloat) } },
});

const PerformanceSettingsType = new GraphQLObjectType({
  name: "PerformanceSettings",
  fields: {
    ratings: { type: list(PerformanceRatingType), description: "The scale objectives are rated on, lowest first" },
    bands: { type: list(PerformanceBandType) },
    agreement_by: { type: GraphQLString, description: "MM-DD: agreements agreed by" },
    mid_year_by: { type: GraphQLString, description: "MM-DD: mid-year reviews in by" },
    year_end_by: { type: GraphQLString, description: "MM-DD: year-end reviews in by" },
  },
});

const CompanyValueType = new GraphQLObjectType({
  name: "CompanyValue",
  fields: { id: { type: nn(GraphQLID) }, name: { type: nn(GraphQLString) }, description: { type: GraphQLString } },
});

// 👉 Agreements

const rating = (desc) => ({ type: GraphQLInt, description: desc });
const PerformanceObjectiveType = new GraphQLObjectType({
  name: "PerformanceObjective",
  description: "The other side's ratings and comments show once they've submitted that review",
  fields: {
    id: { type: nn(GraphQLID) },
    agreement_id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    weight: { type: nn(GraphQLFloat), description: "Percent; an agreement's add up to 100" },
    progress: { type: nn(GraphQLInt), description: "0 to 100" },
    employee_initial_rating: rating("The person's mid-year rating"),
    employee_initial_comments: { type: GraphQLString },
    manager_initial_rating: rating("The manager's mid-year rating"),
    manager_initial_comments: { type: GraphQLString },
    employee_final_rating: rating("The person's year-end rating"),
    employee_final_comments: { type: GraphQLString },
    manager_final_rating: rating("The manager's year-end rating: the score counts these"),
    manager_final_comments: { type: GraphQLString },
  },
});

const PerformanceAgreementValueType = new GraphQLObjectType({
  name: "PerformanceAgreementValue",
  fields: {
    company_value: { type: CompanyValueType, resolve: (r) => CompanyValue.findByPk(r.company_value_id) },
    rating: { type: GraphQLInt },
    comments: { type: GraphQLString },
  },
});

// A field the caller sees once `side` has submitted `stage` (or it's theirs, or they're HR)
const shownAfter = (side, stage, field, type = GraphQLString) => ({
  type,
  resolve: async (a, _, context) => (p.agreementView(await context(), a).shown(side, stage) ? a[field] : null),
});

const PerformanceAgreementType = new GraphQLObjectType({
  name: "PerformanceAgreement",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    employee: { type: nn(UserType), resolve: (a) => User.findByPk(a.employee_id) },
    manager: { ...userOf("manager_id"), resolve: (a, ...rest) => (a.page ? a.page.managerOf(a) : userOf("manager_id").resolve(a, ...rest)) },
    period_year: { type: nn(GraphQLInt) },
    role: { type: GraphQLString, description: "Their role for the year" },
    status: { type: nn(GraphQLString), description: "draft | sent | active | completed" },
    stage: { type: nn(GraphQLString), description: "draft | sent | mid_year | year_end | completed" },
    my_role: {
      type: GraphQLString,
      description: "employee | manager | hr: how you relate to it",
      resolve: async (a, _, context) => p.roleIn(await context(), a),
    },
    sent_at: iso("sent_at"),
    agreed_at: iso("agreed_at"),
    change_request: { type: GraphQLString, description: "What the person asked to change, when they sent it back" },
    employee_initial_review_at: iso("employee_initial_review_at"),
    manager_initial_review_at: iso("manager_initial_review_at"),
    employee_final_review_at: iso("employee_final_review_at"),
    manager_final_review_at: iso("manager_final_review_at"),
    employee_initial_comments: shownAfter("employee", "initial", "employee_initial_comments"),
    manager_initial_comments: shownAfter("manager", "initial", "manager_initial_comments"),
    employee_comments: shownAfter("employee", "final", "employee_comments"),
    manager_comments: shownAfter("manager", "final", "manager_comments"),
    development_areas: shownAfter("manager", "final", "development_areas"),
    training_recommendations: shownAfter("manager", "final", "training_recommendations"),
    values: {
      type: list(PerformanceAgreementValueType),
      description: "The manager's year-end ratings of the company values",
      resolve: async (a, _, context) =>
        p.agreementView(await context(), a).shown("manager", "final") ? PerformanceAgreementValue.findAll({ where: { agreement_id: a.id } }) : [],
    },
    score: { type: GraphQLFloat, description: "When complete: the weighted average of the manager's year-end ratings" },
    band: { type: GraphQLString, description: "When complete: the overall rating the score falls in" },
    completed_at: iso("completed_at"),
    objectives: {
      type: list(PerformanceObjectiveType),
      resolve: async (a, _, context) => {
        const ctx = await context();
        return (await p.objectivesOf(a)).map((o) => p.objectiveView(ctx, a, o));
      },
    },
    total_weight: {
      type: nn(GraphQLFloat),
      resolve: async (a) => Math.round((await PerformanceObjective.sum("weight", { where: { agreement_id: a.id } })) * 100) / 100 || 0,
    },
    progress: {
      type: nn(GraphQLInt),
      description: "Weighted progress across objectives, 0 to 100",
      resolve: async (a) => {
        const objectives = a.page ? await a.page.objectivesOf(a) : await PerformanceObjective.findAll({ where: { agreement_id: a.id } });
        const total = objectives.reduce((s, o) => s + o.weight, 0);
        return total ? Math.round(objectives.reduce((s, o) => s + o.weight * o.progress, 0) / total) : 0;
      },
    },
    objective_count: { type: nn(GraphQLInt), resolve: async (a) => (a.page ? (await a.page.objectivesOf(a)).length : PerformanceObjective.count({ where: { agreement_id: a.id } })) },
    attachments: {
      type: list(PerformanceAttachmentType),
      description: "Files in the reviews: your own, the other side's once they've submitted that stage, all of them for HR",
      resolve: async (a, _, context) => {
        const ctx = await context();
        return Promise.all((await attachments.forAgreement(ctx, a)).map((att) => attachments.view(ctx, att, a)));
      },
    },
    createdAt: iso("createdAt"),
  }),
});

// Resolvers read stage from the row
const withStage = (a) => {
  if (a) a.stage = p.stageOf(a);
  return a;
};

const PerformanceRosterRowType = new GraphQLObjectType({
  name: "PerformanceRosterRow",
  fields: {
    user: { type: nn(UserType) },
    agreement: { type: PerformanceAgreementType, resolve: (r) => withStage(r.agreement) },
  },
});

const PerformanceSummaryType = new GraphQLObjectType({
  name: "PerformanceSummary",
  fields: {
    year: { type: nn(GraphQLInt) },
    people: { type: nn(GraphQLInt) },
    without_agreement: { type: nn(GraphQLInt) },
    draft: { type: nn(GraphQLInt) },
    sent: { type: nn(GraphQLInt) },
    active: { type: nn(GraphQLInt) },
    completed: { type: nn(GraphQLInt) },
    mid_year_done: { type: nn(GraphQLInt) },
    mid_year_due: { type: nn(GraphQLInt) },
    average_score: { type: GraphQLFloat },
    bands: {
      type: list(new GraphQLObjectType({ name: "PerformanceBandCount", fields: { label: { type: nn(GraphQLString) }, count: { type: nn(GraphQLInt) } } })),
    },
    departments: {
      type: list(
        new GraphQLObjectType({
          name: "PerformanceDepartmentScore",
          fields: { name: { type: nn(GraphQLString) }, average_score: { type: nn(GraphQLFloat) }, count: { type: nn(GraphQLInt) } },
        }),
      ),
    },
    top: { type: list(PerformanceRosterRowType), description: "The ten highest scores" },
  },
});

// 👉 Improvement plans

const ImprovementPlanGoalType = new GraphQLObjectType({
  name: "ImprovementPlanGoal",
  fields: {
    id: { type: nn(GraphQLID) },
    goal: { type: nn(GraphQLString) },
    objective: {
      type: PerformanceObjectiveType,
      description: "The agreement objective it's about",
      resolve: async (g) => (g.objective_id ? (await PerformanceObjective.findByPk(g.objective_id))?.toJSON() ?? null : null),
    },
    resources: { type: GraphQLString, description: "Support and resources given" },
    expected_result: { type: GraphQLString },
    actual_result: { type: GraphQLString },
    progress: { type: nn(GraphQLInt) },
    last_reviewed_at: iso("last_reviewed_at"),
  },
});

const ImprovementPlanReviewType = new GraphQLObjectType({
  name: "ImprovementPlanReview",
  fields: {
    id: { type: nn(GraphQLID) },
    stage: { type: nn(GraphQLString), description: "initial | mid | final" },
    notes: { type: nn(GraphQLString) },
    reviewed_by: userOf("reviewed_by"),
    createdAt: iso("createdAt"),
    attachments: {
      type: list(PerformanceAttachmentType),
      resolve: async (r, _, context) => {
        const ctx = await context();
        return Promise.all((await attachments.forPlanReview(r)).map((att) => attachments.view(ctx, att)));
      },
    },
  },
});

const ImprovementPlanType = new GraphQLObjectType({
  name: "ImprovementPlan",
  fields: {
    id: { type: nn(GraphQLID) },
    employee: { type: nn(UserType), resolve: (r) => User.findByPk(r.employee_id) },
    manager: userOf("manager_id"),
    agreement: { type: PerformanceAgreementType, resolve: async (r) => withStage(r.agreement_id ? await PerformanceAgreement.findByPk(r.agreement_id) : null) },
    reason: { type: nn(GraphQLString) },
    start_date: { type: nn(GraphQLString) },
    end_date: { type: nn(GraphQLString) },
    status: { type: nn(GraphQLString), description: "draft | sent | active | completed | cancelled" },
    my_role: { type: GraphQLString, resolve: async (r, _, context) => p.roleIn(await context(), r) },
    sent_at: iso("sent_at"),
    accepted_at: iso("accepted_at"),
    employee_comments: { type: GraphQLString },
    outcome: { type: GraphQLString, description: p.OUTCOMES.join(" | ") },
    outcome_notes: { type: GraphQLString },
    completed_at: iso("completed_at"),
    cancelled_at: iso("cancelled_at"),
    goals: { type: list(ImprovementPlanGoalType), resolve: (r) => ImprovementPlanGoal.findAll({ where: { plan_id: r.id }, order: [["position", "ASC"]] }) },
    reviews: { type: list(ImprovementPlanReviewType), resolve: (r) => ImprovementPlanReview.findAll({ where: { plan_id: r.id }, order: [["createdAt", "ASC"]] }) },
    progress: {
      type: nn(GraphQLInt),
      description: "Average goal progress",
      resolve: async (r) => {
        const goals = await ImprovementPlanGoal.findAll({ where: { plan_id: r.id } });
        return goals.length ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length) : 0;
      },
    },
    createdAt: iso("createdAt"),
  },
});

// 👉 Inputs

const PerformanceObjectiveInput = new GraphQLInputObjectType({
  name: "PerformanceObjectiveInput",
  fields: { title: { type: nn(GraphQLString) }, description: { type: GraphQLString }, weight: { type: nn(GraphQLFloat) } },
});

const CreatePerformanceAgreementInput = new GraphQLInputObjectType({
  name: "CreatePerformanceAgreementInput",
  fields: {
    employee_id: { type: nn(GraphQLID) },
    period_year: { type: nn(GraphQLInt) },
    manager_id: { type: GraphQLID, description: "HR only. Empty: their manager" },
    role: { type: GraphQLString, description: "Empty: their job title" },
    objectives: { type: new GraphQLList(nn(PerformanceObjectiveInput)) },
  },
});

const UpdatePerformanceAgreementInput = new GraphQLInputObjectType({
  name: "UpdatePerformanceAgreementInput",
  fields: {
    role: { type: GraphQLString },
    manager_id: { type: GraphQLID, description: "HR only" },
    objectives: { type: new GraphQLList(nn(PerformanceObjectiveInput)), description: "The whole list, in order" },
  },
});

const PerformanceReviewInput = new GraphQLInputObjectType({
  name: "PerformanceReviewInput",
  fields: {
    comments: { type: GraphQLString },
    development_areas: { type: GraphQLString, description: "Manager, year-end" },
    training_recommendations: { type: GraphQLString, description: "Manager, year-end" },
    values: {
      type: new GraphQLList(
        nn(
          new GraphQLInputObjectType({
            name: "PerformanceValueRatingInput",
            fields: { company_value_id: { type: nn(GraphQLID) }, rating: { type: nn(GraphQLInt) }, comments: { type: GraphQLString } },
          }),
        ),
      ),
      description: "Manager, year-end: every company value rated",
    },
  },
});

const PerformanceSettingsInput = new GraphQLInputObjectType({
  name: "PerformanceSettingsInput",
  fields: {
    ratings: {
      type: new GraphQLList(nn(new GraphQLInputObjectType({ name: "PerformanceRatingInput", fields: { label: { type: nn(GraphQLString) } } }))),
      description: "Lowest first; valued 1, 2, 3…",
    },
    bands: {
      type: new GraphQLList(
        nn(
          new GraphQLInputObjectType({
            name: "PerformanceBandInput",
            fields: { label: { type: nn(GraphQLString) }, min: { type: nn(GraphQLFloat) }, max: { type: nn(GraphQLFloat) } },
          }),
        ),
      ),
    },
    agreement_by: { type: GraphQLString },
    mid_year_by: { type: GraphQLString },
    year_end_by: { type: GraphQLString },
  },
});

const CompanyValueInput = new GraphQLInputObjectType({
  name: "CompanyValueInput",
  fields: { id: { type: GraphQLID, description: "Empty for a new one" }, name: { type: nn(GraphQLString) }, description: { type: GraphQLString } },
});

const ImprovementPlanInput = new GraphQLInputObjectType({
  name: "ImprovementPlanInput",
  fields: {
    employee_id: { type: GraphQLID, description: "When creating" },
    manager_id: { type: GraphQLID, description: "HR only. Empty: their manager" },
    agreement_id: { type: GraphQLID, description: "Their agreement it follows from" },
    reason: { type: GraphQLString },
    start_date: { type: GraphQLString },
    end_date: { type: GraphQLString },
    goals: {
      type: new GraphQLList(
        nn(
          new GraphQLInputObjectType({
            name: "ImprovementPlanGoalInput",
            fields: {
              goal: { type: nn(GraphQLString) },
              objective_id: { type: GraphQLID },
              resources: { type: GraphQLString },
              expected_result: { type: GraphQLString },
            },
          }),
        ),
      ),
    },
  },
});

module.exports = {
  PerformanceAttachmentType,
  PerformanceSettingsType,
  CompanyValueType,
  PerformanceObjectiveType,
  PerformanceAgreementType,
  PerformanceRosterRowType,
  PerformanceSummaryType,
  ImprovementPlanType,
  ImprovementPlanGoalType,
  ImprovementPlanReviewType,
  PerformanceObjectiveInput,
  CreatePerformanceAgreementInput,
  UpdatePerformanceAgreementInput,
  PerformanceReviewInput,
  PerformanceSettingsInput,
  CompanyValueInput,
  ImprovementPlanInput,
  withStage,
};

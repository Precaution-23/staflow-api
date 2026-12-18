const { GraphQLObjectType, GraphQLNonNull, GraphQLList, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLID } = require("graphql");

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };
const nnId = { type: new GraphQLNonNull(GraphQLID) };
// A timestamp from a raw query (a Date) as ISO text
const when = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });

const AdminType = new GraphQLObjectType({
  name: "Admin",
  description: "Someone on the StaFlow team",
  fields: () => ({ id: nnId, name: nnStr, email: nnStr }),
});

const AdminSessionType = new GraphQLObjectType({
  name: "AdminSession",
  fields: () => ({
    token: { ...nnStr, description: "Send as a Bearer token. Works for 8 hours" },
    admin: { type: new GraphQLNonNull(AdminType) },
  }),
});

const AdminCompanyType = new GraphQLObjectType({
  name: "AdminCompany",
  description: "A company as the StaFlow team sees it: its plan and what it pays",
  fields: () => ({
    id: nnId,
    name: nnStr,
    slug: nnStr,
    status: { ...nnStr, description: "trial, active or suspended" },
    plan: { ...nnStr, description: "What it pays for" },
    current_plan: { ...nnStr, description: "What it works on now (Complete during a trial)" },
    in_trial: nnBool,
    trial_ends_at: when("trial_ends_at"),
    free_until: str,
    requested_plan: str,
    plan_requested_at: when("plan_requested_at"),
    requested_slug: { ...str, description: "The address the company asked for, while the team decides" },
    slug_requested_at: when("slug_requested_at"),
    slug_request_reason: str,
    slug_requested_by: str,
    active_people: nnInt,
    billed_people: nnInt,
    monthly_amount: { ...nnInt, description: "GHS a month on its plan" },
    due_amount: { ...nnInt, description: "GHS owed this month: 0 in a trial, free months or when suspended" },
    subscription_active: { ...nnBool, description: "Whether it can use StaFlow today (helpers/subscription.js)" },
    access_until: { ...str, description: "YYYY-MM-DD: its last day if nothing changes. Null once ended" },
    access_ending: { ...str, description: "What runs out on access_until: trial, paid or unpaid" },
    access_ended_on: { ...str, description: "YYYY-MM-DD: once ended, its last day" },
    created_at: when("created_at"),
  }),
});

const PlanRequestType = new GraphQLObjectType({
  name: "PlanRequest",
  description: "A company's request to change plan, or a change the StaFlow team made",
  fields: () => ({
    id: nnId,
    company_id: nnId,
    company_name: nnStr,
    company_slug: nnStr,
    kind: { ...nnStr, description: "request or change" },
    from_plan: nnStr,
    to_plan: nnStr,
    status: { ...nnStr, description: "pending, approved, declined or replaced (the company asked again)" },
    requester_name: str,
    requester_email: str,
    admin_name: str,
    free_until: { type: GraphQLString, resolve: (r) => (r.free_until ? `${r.free_until instanceof Date ? r.free_until.toISOString() : r.free_until}`.slice(0, 10) : null) },
    note: str,
    decided_at: when("decided_at"),
    created_at: when("created_at"),
  }),
});

const AdminCompanyDetailsType = new GraphQLObjectType({
  name: "AdminCompanyDetails",
  fields: () => ({
    company: { type: new GraphQLNonNull(AdminCompanyType) },
    history: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PlanRequestType))) },
  }),
});

module.exports = { AdminType, AdminSessionType, AdminCompanyType, PlanRequestType, AdminCompanyDetailsType, GraphQLList, GraphQLNonNull };

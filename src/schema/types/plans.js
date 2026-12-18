const { GraphQLObjectType, GraphQLNonNull, GraphQLList, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { MODULES } = require("../../helpers/plans");

const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };

const ModuleType = new GraphQLObjectType({
  name: "Module",
  description: "A part of StaFlow a plan opens",
  fields: () => ({ key: nnStr, title: nnStr, description: nnStr }),
});

const PlanType = new GraphQLObjectType({
  name: "Plan",
  fields: () => ({
    key: nnStr,
    name: nnStr,
    summary: nnStr,
    price: { ...nnInt, description: "GHS per active person a month, invoiced for 1 to 12 months at a time" },
    included_people: { ...nnInt, description: "Every plan covers at least this many people" },
    minimum: { ...nnInt, description: "The least a month costs: included_people × price" },
    modules: {
      type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(ModuleType))),
      resolve: (p) => MODULES.filter((m) => p.modules.includes(m.key)),
    },
  }),
});

const CompanyPlanType = new GraphQLObjectType({
  name: "CompanyPlan",
  description: "The company's plan now, and what a month costs",
  fields: () => ({
    plan: { type: new GraphQLNonNull(PlanType), description: "What it pays for (after any trial)" },
    current: { type: new GraphQLNonNull(PlanType), description: "What it works on now: Complete during the trial" },
    in_trial: nnBool,
    trial_ends_at: { type: GraphQLString },
    free_until: { type: GraphQLString, description: "A pilot's free months end on this date (YYYY-MM-DD)" },
    requested_plan: { type: PlanType, description: "A change asked for that the StaFlow team hasn't made yet" },
    plan_requested_at: { type: GraphQLString },
    active_people: { type: GraphQLInt, description: "People with an active account. Null unless they manage company settings" },
    billed_people: { type: GraphQLInt, description: "At least the plan's included people" },
    monthly_amount: { type: GraphQLInt, description: "GHS a month on the plan it pays for" },
  }),
});

module.exports = { ModuleType, PlanType, CompanyPlanType };

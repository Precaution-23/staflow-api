const { GraphQLObjectType, GraphQLNonNull, GraphQLList, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLID } = require("graphql");

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };
const int = { type: GraphQLInt };

const BillingCheckType = new GraphQLObjectType({
  name: "BillingCheck",
  description: "A quarterly check that found the team changed by at least 5 people (10% from 50 people up), and what came of it",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    check_on: nnStr,
    act_on: { ...nnStr, description: "When it takes effect: the check date, or 14 days after the warning" },
    direction: { ...nnStr, description: "grew or shrank" },
    status: { ...nnStr, description: "warned (waiting), topup (invoiced), credit (off next year's invoice) or cleared (no longer so)" },
    covered_people: nnInt,
    active_people: nnInt,
    people: nnInt,
    months: nnInt,
    amount: nnInt,
    topup_invoice_id: { type: GraphQLID },
    applied_invoice_id: { type: GraphQLID },
  }),
});

const BillingStandingType = new GraphQLObjectType({
  name: "BillingStanding",
  description: "How a company's people compare with what its invoice covers, and what the next quarterly check would do",
  fields: () => ({
    active_people: nnInt,
    billed_now: { ...nnInt, description: "Active people, at least 20" },
    pending_credit: { ...nnInt, description: "GHS of credits waiting for the next yearly invoice" },
    min_people: nnInt,
    min_percent: nnInt,
    notice_days: nnInt,
    invoice_number: { ...str, description: "The year's invoice running now, if any" },
    period_start: str,
    period_end: str,
    covered_people: { ...int, description: "People paid for now, with top-ups and credits" },
    next_check_on: str,
    acts_on: str,
    warned: { type: GraphQLBoolean },
    projected: { ...str, description: "What the next check would do as things stand: grew (top-up), shrank (credit) or nothing" },
    projected_people: int,
    projected_months: int,
    projected_amount: int,
    checks: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(BillingCheckType))) },
  }),
});

module.exports = { BillingStandingType, BillingCheckType };

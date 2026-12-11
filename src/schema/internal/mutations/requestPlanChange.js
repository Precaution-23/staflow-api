const { GraphQLNonNull, GraphQLString } = require("graphql");
const { models } = require("../../../../database/models");
const RequestError = require("../../../utils/RequestError");
const { PLAN_KEYS, planOf, currentPlan, monthlyCost } = require("../../../helpers/plans");
const { sendQuietly } = require("../../../helpers/email");
const companyPlan = require("../queries/companyPlan");
const { CompanyPlanType } = require("../../types/plans");

// The StaFlow team's inbox for plan changes
const teamEmail = () => process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";

module.exports = {
  type: new GraphQLNonNull(CompanyPlanType),
  description: "Asks the StaFlow team to move the company to another plan. The team makes the change; until then it shows as requested",
  args: { plan: { type: new GraphQLNonNull(GraphQLString), description: "starter, growth or complete" } },
  async resolve(_, { plan }, context) {
    const ctx = await context();
    if (!ctx.isOwner && !ctx.can("company.settings")) throw new Error("You don't have permission to change the company's plan");
    if (!PLAN_KEYS.includes(plan)) throw new RequestError([{ field: "plan", message: "Choose a plan" }]);
    const company = ctx.company;
    if (plan === company.plan) throw new RequestError([{ field: "plan", message: "That's already your plan" }]);

    await company.update({ requested_plan: plan, plan_requested_at: new Date() });

    const active = await models.User.count({ where: { status: "active" } });
    const wanted = planOf(plan);
    const cost = monthlyCost(wanted, active);
    sendQuietly(company, teamEmail(), "planRequest", {
      from_name: "StaFlow",
      requester: `${ctx.user.fullName()} (${ctx.user.email})`,
      company_slug: company.slug,
      from_plan: planOf(company.plan).name,
      now_on: currentPlan(company).name,
      to_plan: wanted.name,
      to_plan_key: wanted.key,
      active_people: active,
      amount: cost.amount.toLocaleString("en-GB"),
    });
    return companyPlan.resolve(null, null, context);
  },
};

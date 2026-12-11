const { GraphQLNonNull, GraphQLString } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const RequestError = require("../../../utils/RequestError");
const { PLAN_KEYS, planOf, currentPlan, monthlyCost } = require("../../../helpers/plans");
const { sendQuietly, webUrl } = require("../../../helpers/email");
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

    // A new request takes the place of one still waiting
    await sequelize.transaction(async (transaction) => {
      await models.PlanRequest.update({ status: "replaced" }, { where: { status: "pending" }, transaction });
      await models.PlanRequest.create(
        {
          kind: "request",
          from_plan: company.plan,
          to_plan: plan,
          requested_by_user_id: ctx.user.id,
          requester_name: ctx.user.fullName(),
          requester_email: ctx.user.email,
        },
        { transaction },
      );
      await company.update({ requested_plan: plan, plan_requested_at: new Date() }, { transaction });
    });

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
      button: { label: "Open the admin portal", url: webUrl("/admin") },
    });
    return companyPlan.resolve(null, null, context);
  },
};

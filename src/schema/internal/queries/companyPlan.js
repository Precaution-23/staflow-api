const { GraphQLNonNull } = require("graphql");
const { models } = require("../../../../database/models");
const { CompanyPlanType } = require("../../types/plans");
const { planOf, currentPlan, inTrial, monthlyCost, withMinimum } = require("../../../helpers/plans");

module.exports = {
  type: new GraphQLNonNull(CompanyPlanType),
  description: "The signed-in person's company plan. People counts and cost only for those who manage company settings",
  async resolve(_, __, context) {
    const ctx = await context({ whileEnded: true });
    const c = ctx.company;
    const plan = planOf(c.plan);
    const seesCost = ctx.isOwner || ctx.can("company.settings");
    const active = seesCost ? await models.User.count({ where: { status: "active" } }) : null;
    const cost = seesCost ? monthlyCost(plan, active) : null;
    return {
      plan: withMinimum(plan),
      current: withMinimum(currentPlan(c)),
      in_trial: inTrial(c),
      trial_ends_at: c.trial_ends_at?.toISOString() ?? null,
      free_until: c.free_until ?? null,
      requested_plan: c.requested_plan ? withMinimum(planOf(c.requested_plan)) : null,
      plan_requested_at: c.plan_requested_at?.toISOString() ?? null,
      active_people: active,
      billed_people: cost?.billed_people ?? null,
      monthly_amount: cost?.amount ?? null,
    };
  },
};

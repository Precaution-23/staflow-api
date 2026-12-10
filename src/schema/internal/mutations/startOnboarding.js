const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingType),
  description:
    "Starts onboarding for someone in StaFlow, or someone new (invited now). Sends the checklist's documents and tells everyone with a task. Needs onboarding.manage (and people.invite for someone new).",
  args: { input: { type: new g.GraphQLNonNull(T.StartOnboardingInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("onboarding.manage", "start onboarding");
    if (!input.user_id && input.person) ctx.need("people.invite", "invite someone new");
    return o.startOnboarding(ctx, input);
  },
};

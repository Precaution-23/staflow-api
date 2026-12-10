const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingType),
  description: "Marks an onboarding complete, even with tasks still open. Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("onboarding.manage", "complete onboarding");
    return o.completeOnboarding(ctx, await o.openFor(ctx, id));
  },
};

const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingType),
  description: "Marks an onboarding or offboarding complete, even with tasks still open. Needs onboarding.manage (offboarding.manage for offboarding).",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    return o.completeOnboarding(ctx, await o.needFor(ctx, await o.openFor(ctx, id), "complete it"));
  },
};

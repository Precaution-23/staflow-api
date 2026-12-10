const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingType),
  description:
    "Starts offboarding for someone leaving: their checklist, due counting from their last day, and (by default) their account turned off after it. Sends the checklist's documents and tells everyone with a task. Needs offboarding.manage (and people.status to turn the account off).",
  args: { input: { type: new g.GraphQLNonNull(T.StartOffboardingInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("offboarding.manage", "start offboarding");
    return o.startOffboarding(ctx, input);
  },
};

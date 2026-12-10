const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTaskType),
  description: "Adds a task to one hire's checklist; a document to sign goes out at once. Needs onboarding.manage.",
  args: { onboarding_id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.OnboardingTaskInput) } },
  async resolve(_, { onboarding_id, input }, context) {
    const ctx = await context();
    ctx.need("onboarding.manage", "change checklists");
    return o.addTask(ctx, await o.openFor(ctx, onboarding_id), input);
  },
};

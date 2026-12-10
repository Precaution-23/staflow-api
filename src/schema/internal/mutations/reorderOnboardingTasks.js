const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingType),
  description: "Puts one hire's tasks in a new order: every task id, in order. Needs onboarding.manage.",
  args: { onboarding_id: { type: new g.GraphQLNonNull(g.GraphQLID) }, ids: { type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(g.GraphQLID))) } },
  async resolve(_, { onboarding_id, ids }, context) {
    const ctx = await context();
    ctx.need("onboarding.manage", "change checklists");
    return o.reorderTasks(await o.openFor(ctx, onboarding_id), ids);
  },
};

const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: T.OnboardingType,
  description:
    "Cancels an onboarding and its documents still out for signing. cancel_invite also removes someone who never joined (then returns empty). Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, reason: { type: g.GraphQLString }, cancel_invite: { type: g.GraphQLBoolean } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("onboarding.manage", "cancel onboarding");
    return o.cancelOnboarding(ctx, await o.openFor(ctx, args.id), { reason: args.reason, cancelInvite: !!args.cancel_invite });
  },
};

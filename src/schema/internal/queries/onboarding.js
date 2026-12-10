const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingType),
  description: "One onboarding: HR, the hire and their manager see it all; anyone with a task in it sees their tasks.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  resolve: async (_, { id }, context) => o.openFor(await context(), id),
};

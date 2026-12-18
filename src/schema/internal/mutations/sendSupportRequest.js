const { GraphQLNonNull } = require("graphql");
const { SupportRequestType, SupportRequestInput } = require("../../types/support");
const support = require("../../../helpers/support");

module.exports = {
  type: new GraphQLNonNull(SupportRequestType),
  description: "Sends a problem, feature request, question or billing matter to the StaFlow team. Anyone signed in",
  args: { input: { type: new GraphQLNonNull(SupportRequestInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context({ whileEnded: true });
    const row = await support.create(ctx, input);
    row._mine = true;
    return row;
  },
};

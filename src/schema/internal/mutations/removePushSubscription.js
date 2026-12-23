const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const push = require("../../../helpers/push");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Turns notifications off for this browser",
  args: { endpoint: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: async (_, { endpoint }, context) => push.unsubscribe((await context()).user, endpoint),
};

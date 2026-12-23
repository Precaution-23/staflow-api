const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const push = require("../../../helpers/push");

const str = { type: new GraphQLNonNull(GraphQLString) };

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Turns notifications on for this browser, from its PushSubscription",
  args: { endpoint: str, p256dh: str, auth: str, hello: { type: GraphQLBoolean, description: "Send one now, to show it works" } },
  resolve: async (_, args, context) => push.subscribe((await context()).user, args),
};

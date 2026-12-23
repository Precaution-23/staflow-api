const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const { PushSettingsType } = require("../../types/push");
const push = require("../../../helpers/push");

module.exports = {
  type: new GraphQLNonNull(PushSettingsType),
  description: `Turns one kind of notification on or off, on all your devices: ${push.KINDS.join(" | ")}`,
  args: { kind: { type: new GraphQLNonNull(GraphQLString) }, on: { type: new GraphQLNonNull(GraphQLBoolean) } },
  resolve: async (_, { kind, on }, context) => push.setKind((await context()).user, kind, on),
};

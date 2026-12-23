const { GraphQLNonNull } = require("graphql");
const { PushSettingsType } = require("../../types/push");
const push = require("../../../helpers/push");

module.exports = {
  type: new GraphQLNonNull(PushSettingsType),
  description: "Your notification settings",
  resolve: async (_, args, context) => push.settings((await context()).user),
};

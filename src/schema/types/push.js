const { GraphQLObjectType, GraphQLNonNull, GraphQLString, GraphQLList } = require("graphql");
const { KINDS } = require("../../helpers/push");

const PushSettingsType = new GraphQLObjectType({
  name: "PushSettings",
  description: "Notifications on the person's phones and computers",
  fields: {
    public_key: { type: GraphQLString, description: "What the browser needs to turn them on; null while StaFlow has them off" },
    muted: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLString))), description: `Kinds that are off for them: ${KINDS.join(" | ")}` },
  },
});

module.exports = { PushSettingsType };

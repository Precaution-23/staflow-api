const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const outside = require("../../../helpers/signingOutside");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Public. Emails a 6-digit code to whoever a private signing link is for (once a minute at most).",
  args: { token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token }) => outside.sendCode(token),
};

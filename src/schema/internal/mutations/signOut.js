const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const { endSession } = require("../../../helpers/auth");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Ends this sign-in: its refresh token stops working",
  args: { refresh_token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { refresh_token }) => endSession(refresh_token),
};

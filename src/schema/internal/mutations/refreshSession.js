const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const { refreshSession } = require("../../../helpers/auth");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Swaps a refresh token for a new session. Each refresh token works once.",
  args: { refresh_token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { refresh_token }, context) => refreshSession(refresh_token, { userAgent: context.userAgent }),
};

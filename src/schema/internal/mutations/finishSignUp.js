const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const { finishSignUp } = require("../../../helpers/signups");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "From the sign-up email's link: creates the company and its owner, and signs the owner in",
  args: { token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token }, context) => finishSignUp(token, { userAgent: context.userAgent }),
};

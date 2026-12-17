const { GraphQLNonNull, GraphQLString } = require("graphql");
const { SignUpAddressType } = require("../../types/company");
const { signUpAddress } = require("../../../helpers/signups");

module.exports = {
  type: SignUpAddressType,
  description: "The address a new company will get, from its finish-sign-up link. Null when the link has expired or was used",
  args: { token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token }) => signUpAddress(token),
};

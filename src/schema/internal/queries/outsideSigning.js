const { GraphQLNonNull, GraphQLString } = require("graphql");
const { OutsideSigningType } = require("../../types/signing");
const outside = require("../../../helpers/signingOutside");

module.exports = {
  type: new GraphQLNonNull(OutsideSigningType),
  description: "Public. What a private signing link (sent to someone outside the company) is for, before its code is confirmed.",
  args: { token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token }) => outside.summary(token),
};

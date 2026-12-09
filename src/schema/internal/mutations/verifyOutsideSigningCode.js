const { GraphQLNonNull, GraphQLString } = require("graphql");
const outside = require("../../../helpers/signingOutside");

module.exports = {
  type: new GraphQLNonNull(GraphQLString),
  description: "Public. Checks the emailed code (5 tries). Returns a session for opening the document, good for 2 hours.",
  args: { token: { type: new GraphQLNonNull(GraphQLString) }, code: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token, code }) => outside.verifyCode(token, code),
};

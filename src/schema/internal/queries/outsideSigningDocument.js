const { GraphQLNonNull, GraphQLString } = require("graphql");
const { OutsideSigningDocumentType } = require("../../types/signing");
const outside = require("../../../helpers/signingOutside");

module.exports = {
  type: new GraphQLNonNull(OutsideSigningDocumentType),
  description: "Public. The document behind a private signing link, with the session verifyOutsideSigningCode gave. Notes when they first open it.",
  args: { token: { type: new GraphQLNonNull(GraphQLString) }, session: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token, session }, context) => outside.openDocument(token, session, { ip: context.ip, userAgent: context.userAgent }),
};

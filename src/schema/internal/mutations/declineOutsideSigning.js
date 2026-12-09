const { GraphQLNonNull, GraphQLString } = require("graphql");
const { OutsideSigningDocumentType } = require("../../types/signing");
const outside = require("../../../helpers/signingOutside");

module.exports = {
  type: new GraphQLNonNull(OutsideSigningDocumentType),
  description: "Public. Declines, with a reason (when the document allows it). It stops for everyone.",
  args: {
    token: { type: new GraphQLNonNull(GraphQLString) },
    session: { type: new GraphQLNonNull(GraphQLString) },
    reason: { type: new GraphQLNonNull(GraphQLString) },
  },
  resolve: (_, args, context) => outside.decline(args.token, args.session, args.reason, { ip: context.ip, userAgent: context.userAgent }),
};

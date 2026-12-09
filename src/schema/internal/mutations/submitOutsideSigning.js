const { GraphQLNonNull, GraphQLString, GraphQLList } = require("graphql");
const { OutsideSigningDocumentType, SigningValueInput } = require("../../types/signing");
const outside = require("../../../helpers/signingOutside");

module.exports = {
  type: new GraphQLNonNull(OutsideSigningDocumentType),
  description: "Public. Finishes the part of someone outside the company: the values for their fields.",
  args: {
    token: { type: new GraphQLNonNull(GraphQLString) },
    session: { type: new GraphQLNonNull(GraphQLString) },
    values: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SigningValueInput))) },
  },
  resolve: (_, args, context) => outside.submit(args.token, args.session, args.values, { ip: context.ip, userAgent: context.userAgent }),
};

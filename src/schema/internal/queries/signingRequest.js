const { GraphQLNonNull, GraphQLID } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description:
    "One signing document. People with signing.send open any; others the ones sent to them, once it's their turn (which notes when they first opened it).",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const { request, signer } = await s.openFor(ctx, id);
    if (signer && request.status === "sent") await s.markViewed(signer, { ip: context.ip, userAgent: context.userAgent });
    return request;
  },
};

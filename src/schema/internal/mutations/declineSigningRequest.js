const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Declines a document sent to you, with a reason (when it allows declining). It stops for everyone.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, reason: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, args, context) {
    const ctx = await context();
    const { request, signer } = await s.openFor(ctx, args.id);
    if (!signer) throw new Error("This document wasn't sent to you");
    return s.declineRequest(ctx, request, signer, args.reason, { ip: context.ip, userAgent: context.userAgent });
  },
};

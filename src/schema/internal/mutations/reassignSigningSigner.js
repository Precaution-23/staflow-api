const { GraphQLNonNull, GraphQLID } = require("graphql");
const { SigningSignerType, SigningOutsideInput } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningSignerType),
  description:
    "Gives someone's part to another person before they've finished it: user_id for someone in the company, outside for someone who isn't. Needs signing.send.",
  args: {
    signer_id: { type: new GraphQLNonNull(GraphQLID) },
    user_id: { type: GraphQLID },
    outside: { type: SigningOutsideInput },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "change who signs a document");
    const signer = await models.SigningSigner.findByPk(args.signer_id);
    if (!signer) throw new Error("Signer not found");
    const request = await models.SigningRequest.findByPk(signer.request_id);
    return s.reassignSigner(ctx, request, signer, { user_id: args.user_id, outside: args.outside });
  },
};

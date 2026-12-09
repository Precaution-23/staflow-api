const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Stops a document out for signing. Anyone already asked is emailed. Needs signing.send.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, reason: { type: GraphQLString } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "cancel documents sent for signing");
    const request = await models.SigningRequest.findByPk(args.id);
    if (!request) throw new Error("Document not found");
    return s.cancelRequest(ctx, request, args.reason);
  },
};

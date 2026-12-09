const { GraphQLNonNull, GraphQLID, GraphQLList } = require("graphql");
const { SigningRequestType, SigningSignerInput } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description:
    "Sends a draft. Several people in the Employee part get a copy each (batch_id ties them together). category_id: where finished copies go in employees' personal documents. Needs signing.send.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    signers: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SigningSignerInput))) },
    category_id: { type: GraphQLID },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "send documents for signing");
    const request = await models.SigningRequest.findByPk(args.id);
    if (!request) throw new Error("Document not found");
    return s.sendRequest(ctx, request, args);
  },
};

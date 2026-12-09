const { GraphQLNonNull, GraphQLID, GraphQLInt } = require("graphql");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description: "Emails everyone whose turn it is a reminder. Returns how many. Needs signing.send.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("signing.send", "remind people to sign");
    const request = await models.SigningRequest.findByPk(id);
    if (!request) throw new Error("Document not found");
    return s.remindSigners(ctx, request);
  },
};

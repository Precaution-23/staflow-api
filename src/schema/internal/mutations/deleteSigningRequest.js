const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a draft or template. Sent documents are kept as a record. Needs signing.send.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("signing.send", "delete documents for signing");
    const request = await models.SigningRequest.findByPk(id);
    if (!request) throw new Error("Document not found");
    await s.deleteSetup(request);
    return true;
  },
};

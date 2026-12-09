const { GraphQLNonNull, GraphQLID } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Makes the signed PDF again when everyone finished but it couldn't be made. Needs signing.send.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("signing.send", "finish documents sent for signing");
    const request = await s.finishIfDone(ctx.company, id);
    if (!request) throw new Error("Document not found");
    if (request.status !== "completed") throw new Error("Not everyone has finished yet");
    return request;
  },
};

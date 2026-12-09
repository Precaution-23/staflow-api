const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Starts a draft from a PDF uploaded with requestUpload (area signing). The PDF's own form boxes become fields. Needs signing.send.",
  args: { file_id: { type: new GraphQLNonNull(GraphQLID) }, title: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "send documents for signing");
    return s.createDraft(ctx, args);
  },
};

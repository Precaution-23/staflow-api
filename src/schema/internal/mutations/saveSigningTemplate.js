const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Saves a draft's (or a sent document's) setup as a new template: the PDF, parts, fields and settings. Needs signing.send.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, name: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { id, name }, context) {
    const ctx = await context();
    ctx.need("signing.send", "keep signing templates");
    const source = await models.SigningRequest.findByPk(id);
    if (!source) throw new Error("Document not found");
    const { title } = s.checkSettings({ title: name });
    return s.copySetup(ctx, source, "template", title);
  },
};

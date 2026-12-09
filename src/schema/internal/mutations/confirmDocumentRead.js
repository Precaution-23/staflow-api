const { GraphQLNonNull, GraphQLID } = require("graphql");
const { CompanyDocumentType } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(CompanyDocumentType),
  description: "Confirms you've read a must-read document shared with you (its current version)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const doc = await d.findVisible(ctx, id);
    if (!doc.must_read) throw new Error("This document doesn't need confirming");
    if (!(await d.isSharedWith(ctx.user.id, doc))) throw new Error("This document isn't shared with you");
    await models.DocumentAcknowledgement.findOrCreate({
      where: { document_id: doc.id, user_id: ctx.user.id, version: doc.version },
    });
    return doc;
  },
};

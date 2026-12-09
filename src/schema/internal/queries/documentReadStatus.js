const { GraphQLNonNull, GraphQLList, GraphQLID } = require("graphql");
const { ReadStatusType } = require("../../types/documents");
const d = require("../../../helpers/documents");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(ReadStatusType))),
  description: "Everyone a must-read document is shared with, and when they confirmed it (documents.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("documents.manage", "see who has read documents");
    const doc = await d.findVisible(ctx, id);
    if (!doc.must_read) return [];
    return d.readStatus(doc);
  },
};

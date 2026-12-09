const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const d = require("../../../helpers/documents");
const { deleteFile } = require("../../../helpers/files");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a company document and every version of it (documents.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("documents.manage", "delete company documents");
    const doc = await d.findVisible(ctx, id);
    const versions = await models.CompanyDocumentVersion.findAll({ where: { document_id: doc.id } });
    const fileIds = [...new Set([doc.file_id, ...versions.map((v) => v.file_id)])];
    await doc.destroy();
    for (const file of await models.File.findAll({ where: { id: fileIds } })) {
      await deleteFile(file).catch((e) => console.error("Couldn't remove a document file", e.message));
    }
    return true;
  },
};

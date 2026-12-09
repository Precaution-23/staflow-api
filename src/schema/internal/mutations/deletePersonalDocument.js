const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const d = require("../../../helpers/documents");
const { deleteFile } = require("../../../helpers/files");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a personal document and its file (documents.people, or the person for ones they added)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const doc = await models.PersonalDocument.findByPk(id, { include: [{ association: "category" }, { association: "file" }] });
    if (!doc || !d.canSeePersonal(ctx, doc, doc.category)) throw new Error("Document not found");
    if (!d.canEditPersonal(ctx, doc, doc.category)) throw new Error("You can't delete this document");
    const file = doc.file;
    await doc.destroy();
    await deleteFile(file).catch((e) => console.error("Couldn't remove a document file", e.message));
    return true;
  },
};

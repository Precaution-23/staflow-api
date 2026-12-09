const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PersonalDocumentType, PersonalDocumentInput } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(PersonalDocumentType),
  description: "Changes a personal document's details (documents.people, or the person for ones they added)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, input: { type: new GraphQLNonNull(PersonalDocumentInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    const doc = await models.PersonalDocument.findByPk(id, { include: [{ association: "category" }] });
    if (!doc || !d.canSeePersonal(ctx, doc, doc.category)) throw new Error("Document not found");
    if (!d.canEditPersonal(ctx, doc, doc.category)) throw new Error("You can't change this document");
    const { values, category } = await d.checkPersonalDocument(ctx, input, { doc, userId: doc.user_id });
    await doc.update(values);
    doc.category = category;
    return doc;
  },
};

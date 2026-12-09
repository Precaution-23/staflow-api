const { GraphQLNonNull } = require("graphql");
const { PersonalDocumentType, PersonalDocumentInput } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(PersonalDocumentType),
  description:
    "Adds a personal document from a finished upload: for anyone (documents.people), or for yourself in a category that lets people add their own",
  args: { input: { type: new GraphQLNonNull(PersonalDocumentInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    const userId = Number(input.user_id ?? ctx.user.id);
    if (userId !== Number(ctx.user.id)) ctx.need("documents.people", "add documents for other people");
    if (!(await models.User.findByPk(userId, { attributes: ["id"] }))) throw new Error("Person not found");
    const { values, file, category } = await d.checkPersonalDocument(ctx, input, { userId });
    const doc = await models.PersonalDocument.create({ ...values, user_id: userId, file_id: file.id, uploaded_by: ctx.user.id });
    doc.category = category;
    doc.file = file;
    return doc;
  },
};

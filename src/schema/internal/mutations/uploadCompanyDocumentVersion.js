const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean } = require("graphql");
const { CompanyDocumentType } = require("../../types/documents");
const d = require("../../../helpers/documents");
const RequestError = require("../../../utils/RequestError");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(CompanyDocumentType),
  description:
    "Replaces a company document with a new version (documents.manage). Earlier versions are kept. For a must-read document, ask_again asks everyone to confirm the new version.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    file_id: { type: new GraphQLNonNull(GraphQLID), description: "A ready upload in the company_document area" },
    note: { type: GraphQLString, description: "What changed" },
    ask_again: { type: GraphQLBoolean },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("documents.manage", "change company documents");
    const doc = await d.findVisible(ctx, args.id);
    const file = await d.checkFile(args.file_id, { area: "company_document" });
    const note = d.text(args.note);
    const errors = [];
    if (!file) errors.push({ field: "file_id", message: "Upload the file again" });
    if (note && note.length > 500) errors.push({ field: "note", message: "Use 500 characters or fewer" });
    if (errors.length) throw new RequestError(errors);

    const askAgain = !!args.ask_again && doc.must_read;
    await sequelize.transaction(async (transaction) => {
      const version = doc.version + 1;
      await models.CompanyDocumentVersion.create(
        { document_id: doc.id, file_id: file.id, version, note, uploaded_by: ctx.user.id },
        { transaction },
      );
      await doc.update(
        { file_id: file.id, version, ...(askAgain ? { ack_version: version } : {}), updated_by: ctx.user.id },
        { transaction },
      );
      if (askAgain) await d.confirmFor(ctx.user.id, doc, { transaction });
    });
    doc.file = file;
    if (askAgain) d.notify(d.askToRead, ctx.company, doc, { skipId: ctx.user.id });
    return doc;
  },
};

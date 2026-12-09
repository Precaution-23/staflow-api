const { GraphQLNonNull } = require("graphql");
const { CompanyDocumentType, CompanyDocumentInput } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(CompanyDocumentType),
  description:
    "Adds a company document from a finished upload (documents.manage). A must-read one emails everyone it's shared with.",
  args: { input: { type: new GraphQLNonNull(CompanyDocumentInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("documents.manage", "add company documents");
    const { values, departmentIds, file } = await d.checkCompanyDocument(input);
    const doc = await sequelize.transaction(async (transaction) => {
      const created = await models.CompanyDocument.create(
        { ...values, file_id: file.id, version: 1, ack_version: 1, created_by: ctx.user.id, updated_by: ctx.user.id },
        { transaction },
      );
      await models.CompanyDocumentVersion.create(
        { document_id: created.id, file_id: file.id, version: 1, uploaded_by: ctx.user.id },
        { transaction },
      );
      for (const department_id of departmentIds ?? []) {
        await models.CompanyDocumentDepartment.create({ document_id: created.id, department_id }, { transaction });
      }
      if (created.must_read) await d.confirmFor(ctx.user.id, created, { transaction });
      return created;
    });
    if (doc.must_read) d.notify(d.askToRead, ctx.company, doc, { skipId: ctx.user.id });
    return doc;
  },
};

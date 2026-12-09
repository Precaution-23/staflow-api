const { GraphQLNonNull, GraphQLID } = require("graphql");
const { CompanyDocumentType, CompanyDocumentInput } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { sequelize, models } = require("../../../../database/models");

// Who must read it: nobody unless it's must-read
const readers = async (doc) => (doc.must_read ? new Set((await d.audienceOf(doc)).map((u) => u.id)) : new Set());

module.exports = {
  type: new GraphQLNonNull(CompanyDocumentType),
  description:
    "Changes a company document's details or who it's shared with (documents.manage). People newly asked to read it get an email.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, input: { type: new GraphQLNonNull(CompanyDocumentInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    ctx.need("documents.manage", "change company documents");
    const doc = await d.findVisible(ctx, id);
    const { values, departmentIds } = await d.checkCompanyDocument(input, doc);
    const before = await readers(doc);
    await sequelize.transaction(async (transaction) => {
      const switchedOn = values.must_read && !doc.must_read;
      await doc.update({ ...values, updated_by: ctx.user.id }, { transaction });
      if (switchedOn) await d.confirmFor(ctx.user.id, doc, { transaction });
      if (departmentIds) {
        await models.CompanyDocumentDepartment.destroy({ where: { document_id: doc.id }, transaction });
        for (const department_id of departmentIds) {
          await models.CompanyDocumentDepartment.create({ document_id: doc.id, department_id }, { transaction });
        }
      }
    });
    const added = [...(await readers(doc))].filter((u) => !before.has(u));
    if (added.length) {
      const status = await d.readStatus(doc);
      const who = status.filter((s) => added.includes(s.user.id) && !s.confirmed_at).map((s) => s.user);
      if (who.length) d.notify(d.askToRead, ctx.company, doc, { who, skipId: ctx.user.id });
    }
    return doc;
  },
};

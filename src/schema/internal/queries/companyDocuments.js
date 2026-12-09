const { Op } = require("sequelize");
const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString } = require("graphql");
const { CompanyDocumentType } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(CompanyDocumentType))),
  description: "Company documents you can see (documents.manage: all of them), newest first",
  args: {
    folder_id: { type: GraphQLID, description: "Only this folder; \"none\" for those not in a folder" },
    search: { type: GraphQLString, description: "Words in the title or description" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const where = { [Op.and]: [await d.visibleWhere(ctx)] };
    if (args.folder_id === "none") where[Op.and].push({ folder_id: null });
    else if (args.folder_id) where[Op.and].push({ folder_id: args.folder_id });
    const search = d.text(args.search);
    if (search) {
      const like = { [Op.iLike]: `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
      where[Op.and].push({ [Op.or]: [{ title: like }, { description: like }] });
    }
    return models.CompanyDocument.findAll({ where, include: [{ association: "file" }], order: [["updatedAt", "DESC"]] });
  },
};

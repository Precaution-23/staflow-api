const { Op } = require("sequelize");
const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString } = require("graphql");
const moment = require("moment");
const { PersonalDocumentType } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PersonalDocumentType))),
  description: "Everyone's personal documents (documents.people), soonest to expire first, then newest",
  args: {
    category_id: { type: GraphQLID, description: "Only this category; \"none\" for those without one" },
    expiry: { type: GraphQLString, description: "expired, soon (within 30 days) or expiring (either)" },
    search: { type: GraphQLString, description: "Words in the title or the person's name" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("documents.people", "see everyone's documents");
    const today = d.todayIn(ctx.company);
    const soon = moment(today).add(30, "days").format("YYYY-MM-DD");
    const where = {};
    if (args.category_id === "none") where.category_id = null;
    else if (args.category_id) where.category_id = args.category_id;
    if (args.expiry === "expired") where.expires_on = { [Op.lt]: today };
    else if (args.expiry === "soon") where.expires_on = { [Op.between]: [today, soon] };
    else if (args.expiry === "expiring") where.expires_on = { [Op.lte]: soon };

    const search = d.text(args.search);
    if (search) {
      const like = { [Op.iLike]: `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
      where[Op.or] = [
        { title: like },
        { "$user.first_name$": like },
        { "$user.last_name$": like },
      ];
    }
    return models.PersonalDocument.findAll({
      where,
      include: [{ association: "user" }, { association: "category" }, { association: "file" }],
      order: [
        [sequelize.literal('"PersonalDocument"."expires_on" IS NULL'), "ASC"],
        ["expires_on", "ASC"],
        ["createdAt", "DESC"],
      ],
    });
  },
};

const { Op } = require("sequelize");
const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PersonalDocumentsType } = require("../../types/documents");
const d = require("../../../helpers/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(PersonalDocumentsType),
  description:
    "Someone's personal documents: your own (without HR-only ones), or anyone's with documents.people. Also the documents on their time off requests.",
  args: { user_id: { type: GraphQLID, description: "Leave out for your own" } },
  async resolve(_, args, context) {
    const ctx = await context();
    const userId = Number(args.user_id ?? ctx.user.id);
    const self = userId === Number(ctx.user.id);
    if (!self && !ctx.can("documents.people")) throw new Error("You can't see this person's documents");
    if (!(await models.User.findByPk(userId, { attributes: ["id"] }))) throw new Error("Person not found");

    const rows = await models.PersonalDocument.findAll({
      where: { user_id: userId },
      include: [{ association: "category" }, { association: "file" }],
      order: [["createdAt", "DESC"]],
    });
    const documents = rows.filter((r) => d.canSeePersonal(ctx, r, r.category));
    const upload_categories = await d.uploadCategories(ctx, userId);

    // Time off documents: the person, or whoever sees everyone's time off
    const seesTimeOff = self || ctx.can("timeoff.manage") || ctx.can("timeoff.approve_all");
    const time_off = seesTimeOff
      ? await models.TimeOffRequest.findAll({
          where: { user_id: userId, document_file_id: { [Op.ne]: null } },
          include: [{ association: "type" }, { association: "document" }],
          order: [["start_date", "DESC"]],
        })
      : [];

    return {
      documents,
      upload_categories,
      can_upload: ctx.can("documents.people") || upload_categories.length > 0,
      time_off: time_off.filter((r) => r.document?.status === "ready"),
    };
  },
};

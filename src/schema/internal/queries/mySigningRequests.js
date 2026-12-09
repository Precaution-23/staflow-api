const { Op } = require("sequelize");
const { GraphQLNonNull, GraphQLList, GraphQLString } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const { models } = require("../../../../database/models");

const { SigningRequest, SigningSigner } = models;

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SigningRequestType))),
  description: "Documents sent to you. to_sign: your turn now (the default). done: everything else you've been asked to sign.",
  args: { filter: { type: GraphQLString, description: "to_sign | done" } },
  async resolve(_, args, context) {
    const ctx = await context();
    const toSign = (args.filter || "to_sign") === "to_sign";
    const mine = await SigningSigner.findAll({
      attributes: ["request_id", "status"],
      where: { user_id: ctx.user.id, status: { [Op.ne]: "waiting" } },
      raw: true,
    });
    const pending = mine.filter((m) => m.status === "pending").map((m) => m.request_id);
    if (toSign) {
      return SigningRequest.findAll({
        where: { id: pending, status: "sent" },
        order: [["due_date", "ASC NULLS LAST"], ["sent_at", "DESC"]],
      });
    }
    return SigningRequest.findAll({
      where: {
        id: mine.map((m) => m.request_id),
        [Op.or]: [{ status: { [Op.ne]: "sent" } }, { id: { [Op.notIn]: pending.length ? pending : [0] } }],
      },
      order: [["updatedAt", "DESC"]],
      limit: 200,
    });
  },
};

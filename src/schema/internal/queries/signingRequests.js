const { Op } = require("sequelize");
const { GraphQLNonNull, GraphQLString, GraphQLInt, GraphQLID } = require("graphql");
const { SigningRequestsType } = require("../../types/signing");
const { models } = require("../../../../database/models");

const { SigningRequest, SigningSigner } = models;
const STATUSES = ["draft", "sent", "completed", "declined", "cancelled"];

module.exports = {
  type: new GraphQLNonNull(SigningRequestsType),
  description: "Documents sent for signing (and drafts), most recently changed first. Needs signing.send.",
  args: {
    status: { type: GraphQLString, description: `${STATUSES.join(" | ")}; all of them (not templates) when empty` },
    search: { type: GraphQLString, description: "The title, or the name or email of someone it was sent to" },
    batch_id: { type: GraphQLID, description: "Only the copies sent together" },
    offset: { type: GraphQLInt },
    limit: { type: GraphQLInt },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "see documents sent for signing");
    const and = [];
    if (args.status) {
      if (!STATUSES.includes(args.status)) throw new Error("Unknown status");
      and.push({ status: args.status });
    } else {
      and.push({ status: STATUSES });
    }
    if (args.batch_id) and.push({ batch_id: args.batch_id });
    const term = `${args.search ?? ""}`.trim();
    if (term) {
      const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const signers = await SigningSigner.findAll({
        attributes: ["request_id"],
        where: { [Op.or]: [{ name: { [Op.iLike]: like } }, { email: { [Op.iLike]: like } }] },
        raw: true,
      });
      and.push({ [Op.or]: [{ title: { [Op.iLike]: like } }, { id: signers.map((x) => x.request_id) }] });
    }
    const { count, rows } = await SigningRequest.findAndCountAll({
      where: { [Op.and]: and },
      order: [["updatedAt", "DESC"], ["id", "DESC"]],
      offset: Math.max(0, args.offset || 0),
      limit: Math.min(100, Math.max(1, args.limit || 20)),
    });
    return { total: count, items: rows };
  },
};

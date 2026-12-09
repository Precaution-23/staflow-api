const { GraphQLNonNull, GraphQLList, GraphQLID } = require("graphql");
const { SigningStatusCountType } = require("../../types/signing");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SigningStatusCountType))),
  description: "How many documents (and templates) there are in each status. Needs signing.send.",
  args: { batch_id: { type: GraphQLID, description: "Only the copies sent together" } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "see documents sent for signing");
    const rows = await models.SigningRequest.findAll({
      where: args.batch_id ? { batch_id: args.batch_id } : {},
      attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "count"]],
      group: ["status"],
      raw: true,
    });
    return rows.map((r) => ({ status: r.status, count: Number(r.count) }));
  },
};

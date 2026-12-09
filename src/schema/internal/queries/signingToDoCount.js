const { GraphQLNonNull, GraphQLInt } = require("graphql");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description: "How many documents are waiting for you to sign",
  async resolve(_, __, context) {
    const ctx = await context();
    return models.SigningSigner.count({
      where: { user_id: ctx.user.id, status: "pending" },
      include: [{ association: "request", where: { status: "sent" }, attributes: [] }],
    });
  },
};

const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { models } = require("../../../../database/models");
const { seesEveryone } = require("../../../helpers/roles");

module.exports = {
  type: UserType,
  description: "One person. Everyone can open active colleagues; people who manage people can open anyone.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const user = await models.User.findByPk(id);
    if (!user) return null;
    if (!seesEveryone(ctx) && user.status !== "active" && user.id !== ctx.user.id) return null;
    return user;
  },
};

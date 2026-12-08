const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "HR withdraws an invitation that hasn't been accepted; the person is removed",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    ctx.need("people.invite", "manage invitations");
    const user = await models.User.findByPk(user_id);
    if (!user) throw new Error("Person not found");
    if (user.status !== "invited") throw new Error(`${user.first_name} has already joined: turn their account off instead`);
    await user.destroy();
    return true;
  },
};

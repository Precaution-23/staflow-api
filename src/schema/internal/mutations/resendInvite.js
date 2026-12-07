const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { sendInvite } = require("../../../helpers/invites");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "HR sends a new invitation link; the old one stops working",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can invite people");
    const user = await models.User.findByPk(user_id);
    if (!user) throw new Error("Person not found");
    if (user.status !== "invited") throw new Error(`${user.first_name} has already joined`);
    await sendInvite(user, ctx.company, ctx.user);
    return user;
  },
};

const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { sendInvite, awaitsSignIn } = require("../../../helpers/invites");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "HR sends a new invitation (or, for staff added without a sign-in, a sign-in link); the old link stops working",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    ctx.need("people.invite", "invite people");
    const user = await models.User.findByPk(user_id);
    if (!user) throw new Error("Person not found");
    if (!awaitsSignIn(user)) throw new Error(`${user.first_name} has already joined`);
    await sendInvite(user, ctx.company, ctx.user);
    return user;
  },
};

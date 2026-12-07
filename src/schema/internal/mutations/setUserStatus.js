const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { UserType } = require("../../types/people");
const { retireTokens } = require("../../../helpers/auth");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "HR turns someone's account off (they're signed out and can't sign in) or back on",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    status: { type: new GraphQLNonNull(GraphQLString), description: "active or disabled" },
  },
  async resolve(_, { user_id, status }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can turn accounts on or off");
    if (!["active", "disabled"].includes(status)) throw new Error("Choose active or disabled");
    const user = await models.User.findByPk(user_id);
    if (!user) throw new Error("Person not found");
    if (user.id === ctx.user.id) throw new Error("You can't turn off your own account");
    if (user.role === "owner") throw new Error("The owner's account can't be turned off. Transfer ownership first.");
    if (user.status === "invited") throw new Error(`${user.first_name} hasn't joined yet: cancel the invitation instead`);
    await user.update({ status });
    if (status === "disabled") await retireTokens(user.id, ["refresh", "reset_password"]);
    return user;
  },
};

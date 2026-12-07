const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "The owner makes someone else the owner, and becomes an HR admin",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    if (ctx.user.role !== "owner") throw new Error("Only the owner can transfer ownership");
    const user = await models.User.findByPk(user_id);
    if (!user || user.id === ctx.user.id) throw new Error("Choose someone else");
    if (user.status !== "active") throw new Error(`${user.first_name} needs an active account to become the owner`);
    await sequelize.transaction(async (transaction) => {
      await ctx.user.update({ role: "hr_admin" }, { transaction });
      await user.update({ role: "owner" }, { transaction });
    });
    return user;
  },
};

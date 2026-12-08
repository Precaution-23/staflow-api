const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { sequelize, models } = require("../../../../database/models");
const { giveRole } = require("../../../helpers/roles");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "The owner makes someone else the owner, and becomes an HR admin (keeping any roles they had)",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { user_id }, context) {
    const ctx = await context();
    if (!ctx.isOwner) throw new Error("Only the owner can transfer ownership");
    const user = await models.User.findByPk(user_id);
    if (!user || user.id === ctx.user.id) throw new Error("Choose someone else");
    if (user.status !== "active") throw new Error(`${user.first_name} needs an active account to become the owner`);
    await sequelize.transaction(async (transaction) => {
      await ctx.user.update({ is_owner: false }, { transaction });
      await user.update({ is_owner: true }, { transaction });
      const hrAdmin = await models.Role.hrAdmin({ transaction });
      await giveRole(ctx.user.id, hrAdmin.id, transaction);
    });
    return user;
  },
};

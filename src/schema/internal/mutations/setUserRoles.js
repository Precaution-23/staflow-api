const { GraphQLNonNull, GraphQLID, GraphQLList } = require("graphql");
const { UserType } = require("../../types/people");
const { canHandleRole } = require("../../../helpers/roles");
const RequestError = require("../../../utils/RequestError");
const { sequelize, models } = require("../../../../database/models");

const { User, Role, UserRole } = models;

module.exports = {
  type: new GraphQLNonNull(UserType),
  description:
    "Sets someone's roles to exactly these (roles.manage). Every role given or taken away must be one you could make: you have all its permissions. Not your own roles, and not the owner's.",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    role_ids: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLID))), description: "Empty: no roles (an employee)" },
  },
  async resolve(_, { user_id, role_ids }, context) {
    const ctx = await context();
    ctx.need("roles.manage", "give people roles");
    const user = await User.findByPk(user_id);
    if (!user) throw new Error("Person not found");
    if (user.id === ctx.user.id) throw new Error("You can't change your own roles");
    if (user.is_owner) throw new Error("The owner can already do everything, so their roles don't change");

    const wanted = [...new Set(role_ids.map(String))];
    const roles = await Role.findAll({ where: { id: wanted } });
    if (roles.length !== wanted.length) throw new RequestError([{ field: "role_ids", message: "Choose roles from the list" }]);
    const current = await user.loadRoles();
    const currentIds = current.map((r) => String(r.id));
    const changing = [...roles.filter((r) => !currentIds.includes(String(r.id))), ...current.filter((r) => !wanted.includes(String(r.id)))];
    const blocked = changing.filter((r) => !canHandleRole(ctx, r));
    if (blocked.length) {
      throw new RequestError([
        { field: "role_ids", message: `You can't give or take away ${blocked.map((r) => r.name).join(", ")}: it has permissions you don't have` },
      ]);
    }

    await sequelize.transaction(async (transaction) => {
      await UserRole.destroy({ where: { user_id: user.id, role_id: currentIds.filter((id) => !wanted.includes(id)) }, transaction });
      for (const r of roles) {
        if (!currentIds.includes(String(r.id))) await UserRole.create({ user_id: user.id, role_id: r.id }, { transaction });
      }
    });
    user.roles = undefined;
    return user;
  },
};

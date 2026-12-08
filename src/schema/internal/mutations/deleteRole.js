const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { canHandleRole } = require("../../../helpers/roles");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a role (roles.manage) and takes it away from everyone who had it. HR admin can't be deleted.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("roles.manage", "manage roles");
    const role = await models.Role.findByPk(id);
    if (!role) throw new Error("Role not found");
    if (role.isBuiltIn()) throw new Error(`${role.name} is built in and can't be deleted`);
    if (!canHandleRole(ctx, role)) throw new Error(`${role.name} has permissions you don't have, so you can't delete it`);
    await role.destroy();
    return true;
  },
};

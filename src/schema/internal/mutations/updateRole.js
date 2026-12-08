const { GraphQLNonNull, GraphQLString, GraphQLList, GraphQLID } = require("graphql");
const { RoleType } = require("../../types/roles");
const { checkRole, canHandleRole } = require("../../../helpers/roles");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RoleType),
  description:
    "Changes a role (roles.manage): only the fields sent change. You need every permission it has now and every one it will have. HR admin can't be changed.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    name: { type: GraphQLString },
    description: { type: GraphQLString },
    permissions: { type: new GraphQLList(new GraphQLNonNull(GraphQLString)), description: "Permission keys" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("roles.manage", "manage roles");
    const role = await models.Role.findByPk(args.id);
    if (!role) throw new Error("Role not found");
    if (role.isBuiltIn()) throw new Error(`${role.name} is built in and can't be changed`);
    if (!canHandleRole(ctx, role)) throw new Error(`${role.name} has permissions you don't have, so you can't change it`);
    const { values, errors } = await checkRole(ctx, args, role);
    if (errors.length) throw new RequestError(errors);
    return role.update(values);
  },
};

const { GraphQLNonNull, GraphQLString, GraphQLList } = require("graphql");
const { RoleType } = require("../../types/roles");
const { checkRole } = require("../../../helpers/roles");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(RoleType),
  description: "Makes a role (roles.manage). Only permissions you have can go in it.",
  args: {
    name: { type: new GraphQLNonNull(GraphQLString) },
    description: { type: GraphQLString },
    permissions: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLString))), description: "Permission keys" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("roles.manage", "manage roles");
    const { values, errors } = await checkRole(ctx, args);
    if (errors.length) throw new RequestError(errors);
    return models.Role.create(values);
  },
};

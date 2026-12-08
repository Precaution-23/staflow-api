const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PermissionType } = require("../../types/roles");
const { PERMISSIONS } = require("../../../helpers/permissions");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PermissionType))),
  description: "Everything a role can allow, in the order to show them",
  async resolve(_, __, context) {
    await context();
    return PERMISSIONS;
  },
};

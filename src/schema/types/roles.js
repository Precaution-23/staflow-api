const { GraphQLObjectType, GraphQLNonNull, GraphQLList, GraphQLID, GraphQLInt, GraphQLString, GraphQLBoolean } = require("graphql");
const { models } = require("../../../database/models");

const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const list = (t) => new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(t)));

const PermissionType = new GraphQLObjectType({
  name: "Permission",
  description: "Something a role can allow",
  fields: {
    key: { ...nnStr, description: "e.g. people.invite" },
    area: { ...nnStr, description: "People, Departments, Company or Access" },
    title: nnStr,
    description: nnStr,
  },
});

const RoleType = new GraphQLObjectType({
  name: "Role",
  fields: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    key: { type: GraphQLString, description: "hr_admin for the built-in HR admin role; null for the company's own" },
    name: nnStr,
    description: { type: GraphQLString },
    built_in: { type: new GraphQLNonNull(GraphQLBoolean), description: "Can't be changed or deleted", resolve: (r) => r.isBuiltIn() },
    permissions: { type: list(GraphQLString), description: "Permission keys", resolve: (r) => r.allPermissions() },
    people_count: {
      type: new GraphQLNonNull(GraphQLInt),
      description: "How many people have it (invited ones included)",
      resolve: (r) => models.UserRole.count({ where: { role_id: r.id } }),
    },
    can_assign: {
      type: new GraphQLNonNull(GraphQLBoolean),
      description: "Whether you can give it to people, take it away, change or delete it: you have roles.manage and every permission in it",
      async resolve(r, _, context) {
        const ctx = await context();
        const { canHandleRole } = require("../../helpers/roles");
        return ctx.can("roles.manage") && canHandleRole(ctx, r);
      },
    },
  },
});

module.exports = { PermissionType, RoleType };

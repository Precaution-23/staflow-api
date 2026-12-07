const {
  GraphQLObjectType,
  GraphQLNonNull,
  GraphQLID,
  GraphQLString,
  GraphQLBoolean,
} = require("graphql");
const { models } = require("../../../database/models");
const { FileType } = require("./files");

const iso = (field) => ({ type: GraphQLString, resolve: (r) => r[field]?.toISOString() ?? null });

const UserType = new GraphQLObjectType({
  name: "User",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    email: { type: new GraphQLNonNull(GraphQLString) },
    first_name: { type: new GraphQLNonNull(GraphQLString) },
    last_name: { type: new GraphQLNonNull(GraphQLString) },
    full_name: { type: new GraphQLNonNull(GraphQLString), resolve: (u) => u.fullName() },
    role: { type: new GraphQLNonNull(GraphQLString) },
    status: { type: new GraphQLNonNull(GraphQLString) },
    is_hr: { type: new GraphQLNonNull(GraphQLBoolean), resolve: (u) => u.isHR() },
    employee_number: { type: GraphQLString },
    theme: { type: GraphQLString },
    email_verified: { type: new GraphQLNonNull(GraphQLBoolean), resolve: (u) => !!u.email_verified_at },
    avatar: {
      type: FileType,
      resolve: (u) => (u.avatar_file_id ? models.File.findByPk(u.avatar_file_id) : null),
    },
    last_login_at: iso("last_login_at"),
    createdAt: iso("createdAt"),
  }),
});

module.exports = { UserType };

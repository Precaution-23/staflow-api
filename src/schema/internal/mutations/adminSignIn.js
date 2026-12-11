const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AdminSessionType } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(AdminSessionType),
  description: "Signs a StaFlow admin in to the admin portal",
  args: { email: { type: new GraphQLNonNull(GraphQLString) }, password: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { email, password }, context) => admin.signIn(email, password, { ip: context.ip }),
};

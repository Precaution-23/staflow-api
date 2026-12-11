const { GraphQLNonNull } = require("graphql");
const { AdminType } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(AdminType),
  description: "The signed-in StaFlow admin",
  resolve: () => admin.signedInAdmin(),
};

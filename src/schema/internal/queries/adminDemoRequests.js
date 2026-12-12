const { GraphQLNonNull, GraphQLList } = require("graphql");
const { DemoRequestType } = require("../../types/demos");
const admin = require("../../../helpers/admin");
const demos = require("../../../helpers/demos");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(DemoRequestType))),
  description: "Demo requests from the public site, newest first. StaFlow admins only",
  async resolve() {
    await admin.signedInAdmin();
    return demos.list();
  },
};

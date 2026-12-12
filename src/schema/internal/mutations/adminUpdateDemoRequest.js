const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { DemoRequestType } = require("../../types/demos");
const admin = require("../../../helpers/admin");
const demos = require("../../../helpers/demos");

module.exports = {
  type: new GraphQLNonNull(DemoRequestType),
  description: "Moves a demo request along (contacted, booked, closed) and keeps a note. StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, status: { type: GraphQLString }, note: { type: GraphQLString } },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    return demos.update(me, args.id, args);
  },
};

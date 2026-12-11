const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { AdminCompanyType } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(AdminCompanyType),
  description: "Moves a company to a plan now, ending any trial and settling any pending request. StaFlow admins only",
  args: {
    company_id: { type: new GraphQLNonNull(GraphQLID) },
    plan: { type: new GraphQLNonNull(GraphQLString), description: "starter, growth or complete" },
    free_until: { type: GraphQLString, description: "YYYY-MM-DD: nothing to pay until then (a pilot). Empty clears it; leave out to keep it" },
    note: { type: GraphQLString },
  },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    return admin.setPlan(me, args.company_id, args);
  },
};

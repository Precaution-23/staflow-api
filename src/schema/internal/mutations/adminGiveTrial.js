const { GraphQLNonNull, GraphQLID, GraphQLInt } = require("graphql");
const { AdminCompanyType } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(AdminCompanyType),
  description: "Gives a company every module (Complete) free for this many days from today. StaFlow admins only",
  args: { company_id: { type: new GraphQLNonNull(GraphQLID) }, days: { type: new GraphQLNonNull(GraphQLInt) } },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    return admin.giveTrial(me, args.company_id, args.days);
  },
};

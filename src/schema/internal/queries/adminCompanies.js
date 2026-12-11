const { AdminCompanyType, GraphQLList, GraphQLNonNull } = require("../../types/admin");
const admin = require("../../../helpers/admin");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AdminCompanyType))),
  description: "Every company, A to Z, with its plan and what it pays. StaFlow admins only",
  async resolve() {
    await admin.signedInAdmin();
    return admin.companies();
  },
};

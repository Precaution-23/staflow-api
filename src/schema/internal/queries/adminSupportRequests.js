const { AdminSupportRequestType } = require("../../types/support");
const { GraphQLList, GraphQLNonNull } = require("../../types/admin");
const admin = require("../../../helpers/admin");
const support = require("../../../helpers/support");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AdminSupportRequestType))),
  description: "Every company's support requests, newest first (at most 1,000). StaFlow admins only",
  async resolve() {
    await admin.signedInAdmin();
    return support.adminList();
  },
};

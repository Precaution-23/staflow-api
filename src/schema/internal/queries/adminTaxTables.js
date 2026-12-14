const { GraphQLNonNull, GraphQLList } = require("graphql");
const { TaxTableType } = require("../../types/payroll");
const admin = require("../../../helpers/admin");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(TaxTableType))),
  description: "Every PAYE and SSNIT table, newest first in each kind. StaFlow admins only",
  async resolve() {
    await admin.signedInAdmin();
    return payroll.taxTables();
  },
};

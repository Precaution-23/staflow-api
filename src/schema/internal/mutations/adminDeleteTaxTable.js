const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const admin = require("../../../helpers/admin");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a tax table (never the last of its kind). StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }) {
    await admin.signedInAdmin();
    return payroll.deleteTaxTable(id);
  },
};

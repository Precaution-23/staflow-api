const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(InvoiceType),
  description: "Undoes marking an invoice paid. StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args) {
    await admin.signedInAdmin();
    return invoices.markUnpaid(args.id);
  },
};

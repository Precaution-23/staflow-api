const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(InvoiceType),
  description: "Cancels an unpaid invoice (it stays in the list, marked void). StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, reason: { type: GraphQLString } },
  async resolve(_, args) {
    await admin.signedInAdmin();
    return invoices.voidInvoice(args.id, args.reason);
  },
};

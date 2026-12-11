const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(InvoiceType),
  description: "Records that an invoice was paid. StaFlow admins only",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    paid_on: { type: GraphQLString, description: "YYYY-MM-DD, today if left out" },
    reference: { type: GraphQLString, description: "The bank or Mobile Money reference" },
  },
  async resolve(_, args) {
    await admin.signedInAdmin();
    return invoices.markPaid(args.id, args);
  },
};

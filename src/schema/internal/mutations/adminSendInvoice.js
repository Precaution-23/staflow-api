const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(InvoiceType),
  description: "Emails an invoice as a PDF (again). StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, to: { type: GraphQLString, description: "Leave out for the company's owner" } },
  async resolve(_, args) {
    await admin.signedInAdmin();
    return invoices.email(args.id, args.to);
  },
};

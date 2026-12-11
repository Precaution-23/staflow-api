const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(InvoiceType))),
  description: "Invoices, newest first: every company's, or one's. StaFlow admins only",
  args: { company_id: { type: GraphQLID } },
  async resolve(_, args) {
    await admin.signedInAdmin();
    return invoices.list({ companyId: args.company_id });
  },
};

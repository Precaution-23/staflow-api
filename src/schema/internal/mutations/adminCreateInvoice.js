const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(InvoiceType),
  description: "Invoices a company for a year of its plan, and emails it as a PDF if send is true. StaFlow admins only",
  args: {
    company_id: { type: new GraphQLNonNull(GraphQLID) },
    period_start: { type: new GraphQLNonNull(GraphQLString), description: "YYYY-MM-DD: the year it covers starts here" },
    free_months: { type: GraphQLInt, description: "Leave out to count them from the company's free_until" },
    note: { type: GraphQLString },
    send: { type: GraphQLBoolean },
    to: { type: GraphQLString, description: "Email it here instead of to the company's owner" },
  },
  async resolve(_, args) {
    const me = await admin.signedInAdmin();
    const company = await admin.company(args.company_id);
    if (!company) throw new Error("Company not found");
    return invoices.create(me, company, args);
  },
};

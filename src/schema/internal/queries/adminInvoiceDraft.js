const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(InvoiceTermsType),
  description: "What a company's next months would be invoiced at. Starts after its last invoice unless period_start is given. StaFlow admins only",
  args: { company_id: { type: new GraphQLNonNull(GraphQLID) }, period_start: { type: GraphQLString }, months: { type: GraphQLInt, description: "1 to 12; leave out for 12" }, free_months: { type: GraphQLInt } },
  async resolve(_, args) {
    await admin.signedInAdmin();
    const company = await admin.company(args.company_id);
    if (!company) throw new Error("Company not found");
    return invoices.draft(company, args.period_start, args.months ?? undefined, args.free_months ?? undefined);
  },
};

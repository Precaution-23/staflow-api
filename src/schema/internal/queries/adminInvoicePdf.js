const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean } = require("graphql");
const { InvoiceType, InvoiceTermsType } = require("../../types/invoices");
const admin = require("../../../helpers/admin");
const invoices = require("../../../helpers/invoices");

module.exports = {
  type: new GraphQLNonNull(GraphQLString),
  description: "An invoice as a PDF, base64. StaFlow admins only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }) {
    await admin.signedInAdmin();
    return (await invoices.pdf(await invoices.find(id))).toString("base64");
  },
};

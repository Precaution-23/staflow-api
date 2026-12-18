const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString } = require("graphql");
const { InvoiceType } = require("../../types/invoices");
const invoices = require("../../../helpers/invoices");

// Invoices are for those who see the plan and its cost
async function check(context) {
  const ctx = await context({ whileEnded: true });
  if (!ctx.isOwner && !ctx.can("company.settings")) throw new Error("You don't have permission to see the company's invoices");
}

module.exports = {
  type: new GraphQLNonNull(GraphQLString),
  description: "One of the company's invoices as a PDF, base64",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    await check(context);
    const inv = await invoices.oursOne(id);
    if (!inv) throw new Error("Invoice not found");
    return (await invoices.pdf(inv)).toString("base64");
  },
};

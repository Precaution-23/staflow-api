const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString } = require("graphql");
const { InvoiceType } = require("../../types/invoices");
const invoices = require("../../../helpers/invoices");

// Invoices are for those who see the plan and its cost
async function check(context) {
  const ctx = await context({ whileEnded: true });
  if (!ctx.isOwner && !ctx.can("company.settings")) throw new Error("You don't have permission to see the company's invoices");
}

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(InvoiceType))),
  description: "The company's StaFlow invoices, newest first. For its owner and those who manage company settings",
  async resolve(_, __, context) {
    await check(context);
    return invoices.ours();
  },
};

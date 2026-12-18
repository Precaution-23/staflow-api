const { GraphQLNonNull } = require("graphql");
const { PaymentDetailsType } = require("../../types/paymentDetails");
const paymentDetails = require("../../../helpers/paymentDetails");

module.exports = {
  type: new GraphQLNonNull(PaymentDetailsType),
  description: "How to pay StaFlow's invoices. For the company's owner and those who manage company settings, also once its subscription has ended",
  async resolve(_, __, context) {
    const ctx = await context({ whileEnded: true });
    if (!ctx.isOwner && !ctx.can("company.settings")) throw new Error("You don't have permission to see how to pay StaFlow");
    return paymentDetails.full();
  },
};

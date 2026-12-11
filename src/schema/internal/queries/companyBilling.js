const { GraphQLNonNull } = require("graphql");
const { BillingStandingType } = require("../../types/billing");
const billing = require("../../../helpers/billing");

module.exports = {
  type: new GraphQLNonNull(BillingStandingType),
  description: "How the company's people compare with what it has paid for, and what the next quarterly check would do. For its owner and those who manage company settings",
  async resolve(_, __, context) {
    const ctx = await context();
    if (!ctx.isOwner && !ctx.can("company.settings")) throw new Error("You don't have permission to see the company's billing");
    return billing.standing();
  },
};

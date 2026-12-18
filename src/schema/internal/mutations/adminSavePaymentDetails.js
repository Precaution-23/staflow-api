const { GraphQLNonNull } = require("graphql");
const { PaymentDetailsType, PaymentDetailsInput } = require("../../types/paymentDetails");
const admin = require("../../../helpers/admin");
const paymentDetails = require("../../../helpers/paymentDetails");

module.exports = {
  type: new GraphQLNonNull(PaymentDetailsType),
  description: "Saves how companies pay StaFlow: the whole form. Invoices show it from then on. StaFlow admins only",
  args: { input: { type: new GraphQLNonNull(PaymentDetailsInput) } },
  async resolve(_, { input }) {
    const me = await admin.signedInAdmin();
    return paymentDetails.save(me, input);
  },
};

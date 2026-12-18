const { GraphQLNonNull } = require("graphql");
const { PaymentDetailsType } = require("../../types/paymentDetails");
const admin = require("../../../helpers/admin");
const paymentDetails = require("../../../helpers/paymentDetails");

module.exports = {
  type: new GraphQLNonNull(PaymentDetailsType),
  description: "How companies pay StaFlow, for the admin portal's Payment details page. StaFlow admins only",
  async resolve() {
    await admin.signedInAdmin();
    return paymentDetails.full();
  },
};

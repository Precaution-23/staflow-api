const { GraphQLNonNull } = require("graphql");
const { CompanyType } = require("../../types/company");
const { cancelRequest } = require("../../../helpers/addressRequests");

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description: "Withdraws the company's request for a new address",
  async resolve(_, __, context) {
    return cancelRequest(await context());
  },
};

const { GraphQLNonNull, GraphQLString } = require("graphql");
const { CompanyType } = require("../../types/company");
const { requestChange } = require("../../../helpers/addressRequests");

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description: "Asks the StaFlow team to change the company's address. They make the change (the old address keeps forwarding) or decline. The owner and company settings",
  args: {
    address: { type: new GraphQLNonNull(GraphQLString), description: "kente for kente.staflow.app" },
    reason: { type: GraphQLString },
  },
  async resolve(_, args, context) {
    return requestChange(await context(), args);
  },
};

const { GraphQLNonNull, GraphQLList, GraphQLString } = require("graphql");
const { suggestionsFor } = require("../../../helpers/addressRequests");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLString))),
  description: "Free addresses made from the company's name, to offer when asking to change address. The owner and company settings",
  async resolve(_, __, context) {
    const ctx = await context();
    if (!ctx.isOwner && !ctx.can("company.settings")) throw new Error("You don't have permission to change the company's address");
    return suggestionsFor(ctx.company);
  },
};

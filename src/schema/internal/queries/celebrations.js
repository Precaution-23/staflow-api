const { GraphQLNonNull, GraphQLList, GraphQLInt } = require("graphql");
const { CelebrationType } = require("../../types/people");
const { celebrations } = require("../../../helpers/people");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(CelebrationType))),
  description: "Birthdays and work anniversaries coming up, as the company's settings allow",
  args: { days: { type: GraphQLInt, defaultValue: 14, description: "How far ahead, up to 60" } },
  async resolve(_, { days }, context) {
    const { company } = await context();
    return celebrations(company, Math.min(Math.max(days ?? 14, 1), 60));
  },
};

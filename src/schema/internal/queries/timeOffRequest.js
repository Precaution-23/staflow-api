const { GraphQLNonNull, GraphQLID } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const { findVisible } = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(RequestType),
  description: "One request: for the person, whoever decides it, their manager and HR",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return findVisible(await context(), id);
  },
};

const { GraphQLNonNull, GraphQLInt } = require("graphql");
const { models } = require("../../../../database/models");
const { waitingFor } = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description: "How many requests are waiting for you (for the sidebar badge)",
  async resolve(_, __, context) {
    const ctx = await context();
    return models.TimeOffRequest.count({ where: waitingFor(ctx, "mine") });
  },
};

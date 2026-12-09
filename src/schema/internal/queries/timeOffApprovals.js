const { GraphQLNonNull, GraphQLList, GraphQLString } = require("graphql");
const { RequestType } = require("../../types/timeOff");
const { models } = require("../../../../database/models");
const { waitingFor } = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(RequestType))),
  description:
    "Pending requests you can decide, soonest first. mine (default): sent to you, plus the HR queue for timeoff.approve_all; all: every pending request (approve_all).",
  args: { scope: { type: GraphQLString, defaultValue: "mine" } },
  async resolve(_, { scope }, context) {
    const ctx = await context();
    return models.TimeOffRequest.findAll({
      where: waitingFor(ctx, scope),
      include: [{ association: "type" }, { association: "user" }],
      order: [["start_date", "ASC"], ["id", "ASC"]],
    });
  },
};

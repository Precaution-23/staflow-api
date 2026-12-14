const { GraphQLNonNull, GraphQLInt } = require("graphql");
const { toDecideCount } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description: "How many corrections are waiting for me",
  async resolve(_, __, context) {
    return toDecideCount(await context());
  },
};

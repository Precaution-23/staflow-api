const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a draft pay run (payroll.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return payRuns.deleteRun(await context(), id);
  },
};

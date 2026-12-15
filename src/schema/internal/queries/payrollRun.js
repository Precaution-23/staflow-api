const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayRunType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunType),
  description: "A pay run with everyone's pay (payroll.manage, or its second approver)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return payRuns.run(await context(), id);
  },
};

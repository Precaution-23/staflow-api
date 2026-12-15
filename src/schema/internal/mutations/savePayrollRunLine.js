const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayRunLineType, PayRunLineInput } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayRunLineType),
  description: "Changes someone's pay in a draft run: basic, items, left out, a note (payroll.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, input: { type: new GraphQLNonNull(PayRunLineInput) } },
  async resolve(_, { id, input }, context) {
    return payRuns.saveLine(await context(), id, input);
  },
};

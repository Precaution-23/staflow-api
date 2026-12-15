const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { PayrollScheduleType } = require("../../types/payroll");
const payslips = require("../../../helpers/payslips");

module.exports = {
  type: new GraphQLNonNull(PayrollScheduleType),
  description: `A list from an approved run for the bank, SSNIT or GRA (payroll.manage). kind: ${payslips.SCHEDULES.join(" | ")}`,
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, kind: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { id, kind }, context) {
    return payslips.schedule(await context(), id, kind);
  },
};

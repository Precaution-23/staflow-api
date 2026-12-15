const { GraphQLNonNull } = require("graphql");
const { PayrollSettingsType } = require("../../types/payroll");
const payRuns = require("../../../helpers/payRuns");

module.exports = {
  type: new GraphQLNonNull(PayrollSettingsType),
  description: "Payroll settings: who gives pay runs their second approval",
  async resolve(_, __, context) {
    await context();
    return payRuns.settings();
  },
};

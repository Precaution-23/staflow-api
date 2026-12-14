const { GraphQLNonNull } = require("graphql");
const moment = require("moment");
const { PayBreakdownType, PayCalcInput } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");
const { todayIn } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(PayBreakdownType),
  description: "The pay calculator: PAYE, SSNIT and net pay for a basic salary and items (payroll.manage)",
  args: { input: { type: new GraphQLNonNull(PayCalcInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("payroll.manage", "use the pay calculator");
    const on = input.date && moment(input.date, "YYYY-MM-DD", true).isValid() ? input.date : todayIn(ctx.company);
    return payroll.calculate(payroll.cleanCalcInput(input), await payroll.tablesOn(on));
  },
};

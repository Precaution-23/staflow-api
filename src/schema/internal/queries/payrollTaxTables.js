const { GraphQLNonNull, GraphQLObjectType, GraphQLString } = require("graphql");
const { TaxTableType } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");
const { todayIn } = require("../../../helpers/attendance");

const InForce = new GraphQLObjectType({
  name: "PayrollTaxTables",
  fields: { date: { type: new GraphQLNonNull(GraphQLString) }, paye: { type: new GraphQLNonNull(TaxTableType) }, ssnit: { type: new GraphQLNonNull(TaxTableType) } },
});

module.exports = {
  type: new GraphQLNonNull(InForce),
  description: "The PAYE bands and SSNIT rates in force on a date (today if not sent) (payroll.manage)",
  args: { date: { type: GraphQLString } },
  async resolve(_, { date }, context) {
    const ctx = await context();
    ctx.need("payroll.manage", "see the tax rates");
    const on = date || todayIn(ctx.company);
    return { date: on, ...(await payroll.tablesOn(on)) };
  },
};

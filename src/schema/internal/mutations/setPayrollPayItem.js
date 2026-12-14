const { GraphQLNonNull, GraphQLID, GraphQLFloat, GraphQLString } = require("graphql");
const { PayrollPersonType } = require("../../types/payroll");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(PayrollPersonType),
  description: "Gives someone an allowance or deduction, or changes their amount; empty amount: the item's default (payroll.manage)",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    pay_item_id: { type: new GraphQLNonNull(GraphQLID) },
    amount: { type: GraphQLFloat },
    note: { type: GraphQLString },
  },
  async resolve(_, args, context) {
    (await context()).need("payroll.manage", "change people's pay items");
    await payroll.setUserPayItem(args);
    return payroll.person(args.user_id);
  },
};

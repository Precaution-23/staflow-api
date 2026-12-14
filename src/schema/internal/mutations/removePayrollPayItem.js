const { GraphQLNonNull, GraphQLID } = require("graphql");
const { PayrollPersonType } = require("../../types/payroll");
const { models } = require("../../../../database/models");
const payroll = require("../../../helpers/payroll");

module.exports = {
  type: new GraphQLNonNull(PayrollPersonType),
  description: "Takes an allowance or deduction away from someone (payroll.manage)",
  args: { id: { type: new GraphQLNonNull(GraphQLID), description: "The UserPayItem's id" } },
  async resolve(_, { id }, context) {
    (await context()).need("payroll.manage", "change people's pay items");
    const row = await models.UserPayItem.findByPk(id);
    if (!row) throw new Error("That item isn't given to anyone");
    await payroll.removeUserPayItem(id);
    return payroll.person(row.user_id);
  },
};

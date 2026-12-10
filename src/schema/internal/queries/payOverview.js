const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.PayRowType))),
  description: "Everyone's current pay and benefit count. Needs pay.manage.",
  args: { search: { type: g.GraphQLString }, department_id: { type: g.GraphQLID } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("pay.manage", "see everyone's pay");
    return pay.overview(args);
  },
};

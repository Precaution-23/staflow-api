const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Deletes a pay entry recorded by mistake. Needs pay.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "delete pay entries");
    const entry = await models.Compensation.findByPk(id);
    if (!entry) throw new Error("This pay entry doesn't exist");
    await entry.destroy();
    return true;
  },
};

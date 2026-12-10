const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.CompanyValueType))),
  description: "Saves the whole list of company values, in order. Needs performance.manage.",
  args: { values: { type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.CompanyValueInput))) } },
  async resolve(_, { values }, context) {
    const ctx = await context();
    ctx.need("performance.manage", "change company values");
    return p.saveValues(values);
  },
};

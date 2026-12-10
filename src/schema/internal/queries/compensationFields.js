const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.CompensationFieldType))),
  description: "The extra pay fields, in order. include_archived needs pay.manage.",
  args: { include_archived: { type: g.GraphQLBoolean, defaultValue: false } },
  async resolve(_, { include_archived }, context) {
    const ctx = await context();
    if (include_archived && !pay.manages(ctx)) throw new Error("You don't have permission to see archived fields");
    return models.CompensationField.findAll({ where: include_archived ? {} : { active: true }, order: [["position", "ASC"], ["id", "ASC"]] });
  },
};

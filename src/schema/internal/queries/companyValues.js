const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.CompanyValueType))),
  description: "What the company stands for, in order. Anyone signed in.",
  async resolve(_, __, context) {
    await context();
    return models.CompanyValue.findAll({ order: [["position", "ASC"]] });
  },
};

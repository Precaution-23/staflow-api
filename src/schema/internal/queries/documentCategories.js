const { GraphQLNonNull, GraphQLList } = require("graphql");
const { CategoryType } = require("../../types/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(CategoryType))),
  description: "Personal document categories, in order",
  async resolve(_, __, context) {
    await context();
    return models.DocumentCategory.findAll({ order: [["position", "ASC"], ["name", "ASC"]] });
  },
};

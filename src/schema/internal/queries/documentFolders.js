const { GraphQLNonNull, GraphQLList } = require("graphql");
const { FolderType } = require("../../types/documents");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(FolderType))),
  description: "Company document folders, in order",
  async resolve(_, __, context) {
    await context();
    return models.DocumentFolder.findAll({ order: [["position", "ASC"], ["name", "ASC"]] });
  },
};

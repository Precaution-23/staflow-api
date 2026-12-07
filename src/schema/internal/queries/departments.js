const { GraphQLNonNull, GraphQLList } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(DepartmentType))),
  description: "Every department, A to Z; build the tree from parent_id",
  async resolve(_, __, context) {
    await context();
    return models.Department.findAll({ order: [["name", "ASC"]] });
  },
};

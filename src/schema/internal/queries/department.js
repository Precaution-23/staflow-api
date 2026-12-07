const { GraphQLNonNull, GraphQLID } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { models } = require("../../../../database/models");

module.exports = {
  type: DepartmentType,
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    await context();
    return models.Department.findByPk(id);
  },
};

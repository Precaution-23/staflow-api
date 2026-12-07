const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { checkDepartment } = require("../../../helpers/departments");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(DepartmentType),
  description: "HR adds a department, or a sub-department with parent_id",
  args: {
    name: { type: new GraphQLNonNull(GraphQLString) },
    description: { type: GraphQLString },
    parent_id: { type: GraphQLID },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const { values, errors } = await checkDepartment(args);
    if (errors.length) throw new RequestError(errors);
    return models.Department.create(values);
  },
};

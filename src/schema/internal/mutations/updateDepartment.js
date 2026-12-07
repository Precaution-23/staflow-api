const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { checkDepartment } = require("../../../helpers/departments");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(DepartmentType),
  description: "HR renames a department or moves it under another (null parent_id: top level). Only the fields sent change.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    name: { type: GraphQLString },
    description: { type: GraphQLString },
    parent_id: { type: GraphQLID },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const department = await models.Department.findByPk(args.id);
    if (!department) throw new Error("Department not found");
    const { values, errors } = await checkDepartment(args, department);
    if (errors.length) throw new RequestError(errors);
    return department.update(values);
  },
};

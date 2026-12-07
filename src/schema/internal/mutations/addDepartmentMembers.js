const { GraphQLNonNull, GraphQLID, GraphQLList } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { settlePrimary } = require("../../../helpers/departments");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(DepartmentType),
  description: "HR adds people to a department. It becomes the main department of anyone who had none.",
  args: {
    department_id: { type: new GraphQLNonNull(GraphQLID) },
    user_ids: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLID))) },
  },
  async resolve(_, { department_id, user_ids }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const { Department, DepartmentMember, User } = models;
    const department = await Department.findByPk(department_id);
    if (!department) throw new Error("Department not found");
    const ids = [...new Set(user_ids.map(Number))];
    const users = await User.findAll({ where: { id: ids, status: ["active", "invited"] }, attributes: ["id"] });
    if (users.length !== ids.length) throw new Error("Some of those people aren't in the company");

    await sequelize.transaction(async (transaction) => {
      for (const id of ids) {
        await DepartmentMember.findOrCreate({
          where: { department_id: department.id, user_id: id },
          defaults: { department_id: department.id, user_id: id },
          transaction,
        });
        await settlePrimary(id, transaction);
      }
    });
    return department;
  },
};

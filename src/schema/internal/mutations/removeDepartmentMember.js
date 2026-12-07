const { GraphQLNonNull, GraphQLID } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { settlePrimary } = require("../../../helpers/departments");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(DepartmentType),
  description: "HR takes someone out of a department (if they led it, it has no lead until HR picks one)",
  args: {
    department_id: { type: new GraphQLNonNull(GraphQLID) },
    user_id: { type: new GraphQLNonNull(GraphQLID) },
  },
  async resolve(_, { department_id, user_id }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const { Department, DepartmentMember } = models;
    const department = await Department.findByPk(department_id);
    if (!department) throw new Error("Department not found");
    const member = await DepartmentMember.findOne({ where: { department_id, user_id } });
    if (!member) return department;
    await sequelize.transaction(async (transaction) => {
      await member.destroy({ transaction });
      await settlePrimary(member.user_id, transaction);
    });
    return department;
  },
};

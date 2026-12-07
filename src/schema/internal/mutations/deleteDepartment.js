const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { settlePrimary } = require("../../../helpers/departments");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "HR deletes a department with no sub-departments; its people stay in the company",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const { Department, DepartmentMember } = models;
    const department = await Department.findByPk(id);
    if (!department) throw new Error("Department not found");
    if (await Department.count({ where: { parent_id: department.id } })) {
      throw new Error(`Move or delete the departments under ${department.name} first`);
    }
    await sequelize.transaction(async (transaction) => {
      const members = await DepartmentMember.findAll({ where: { department_id: department.id }, transaction });
      await department.destroy({ transaction });
      // Anyone whose main department this was gets another as main
      for (const m of members) await settlePrimary(m.user_id, transaction);
    });
    return true;
  },
};

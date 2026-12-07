const { GraphQLNonNull, GraphQLID } = require("graphql");
const { DepartmentType } = require("../../types/people");
const { settlePrimary } = require("../../../helpers/departments");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(DepartmentType),
  description:
    "HR picks who leads (manages) a department, adding them to it if needed; null user_id leaves it without a lead",
  args: {
    department_id: { type: new GraphQLNonNull(GraphQLID) },
    user_id: { type: GraphQLID },
  },
  async resolve(_, { department_id, user_id }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const { Department, DepartmentMember, User } = models;
    const department = await Department.findByPk(department_id);
    if (!department) throw new Error("Department not found");
    if (user_id) {
      const user = await User.findByPk(user_id);
      if (!user || user.status === "disabled") throw new Error("Choose someone with an active account");
    }

    await sequelize.transaction(async (transaction) => {
      await DepartmentMember.update(
        { is_lead: false },
        { where: { department_id: department.id, is_lead: true }, transaction },
      );
      if (!user_id) return;
      const [member] = await DepartmentMember.findOrCreate({
        where: { department_id: department.id, user_id },
        defaults: { department_id: department.id, user_id },
        transaction,
      });
      await member.update({ is_lead: true }, { transaction });
      await settlePrimary(member.user_id, transaction);
    });
    return department;
  },
};

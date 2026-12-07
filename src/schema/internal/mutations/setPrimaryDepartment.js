const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "HR chooses someone's main department (their manager comes from it)",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    department_id: { type: new GraphQLNonNull(GraphQLID) },
  },
  async resolve(_, { user_id, department_id }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change departments");
    const { DepartmentMember, User } = models;
    const user = await User.findByPk(user_id);
    if (!user) throw new Error("Person not found");
    const member = await DepartmentMember.findOne({ where: { user_id, department_id } });
    if (!member) throw new Error(`Add ${user.first_name} to that department first`);
    await sequelize.transaction(async (transaction) => {
      await DepartmentMember.update({ is_primary: false }, { where: { user_id, is_primary: true }, transaction });
      await member.update({ is_primary: true }, { transaction });
    });
    return user;
  },
};

const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { AttendanceRegisterType } = require("../../types/attendance");
const { register } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(AttendanceRegisterType),
  description: "Each person's status each day between two dates, at most 31 (attendance.manage, or a manager's team)",
  args: {
    from: { type: new GraphQLNonNull(GraphQLString) },
    to: { type: new GraphQLNonNull(GraphQLString) },
    department_id: { type: GraphQLID },
  },
  async resolve(_, { from, to, department_id }, context) {
    return register(await context(), { from, to, departmentId: department_id || null });
  },
};

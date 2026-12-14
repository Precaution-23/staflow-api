const { GraphQLNonNull, GraphQLID } = require("graphql");
const { AttendanceTodayType } = require("../../types/attendance");
const { todayBoard } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(AttendanceTodayType),
  description: "Everyone's day so far (attendance.manage), or a manager's team",
  args: { department_id: { type: GraphQLID, description: "Only this department and those below it" } },
  async resolve(_, { department_id }, context) {
    return todayBoard(await context(), { departmentId: department_id || null });
  },
};

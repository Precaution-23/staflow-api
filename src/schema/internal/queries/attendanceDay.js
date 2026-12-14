const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { AttendanceCellType } = require("../../types/attendance");
const { dayFor } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(AttendanceCellType),
  description: "A person's day with its clock-ins: theirs, their manager's or HR's to see",
  args: { user_id: { type: new GraphQLNonNull(GraphQLID) }, date: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { user_id, date }, context) {
    return dayFor(await context(), user_id, date);
  },
};

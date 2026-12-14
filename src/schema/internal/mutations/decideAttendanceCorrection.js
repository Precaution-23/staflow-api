const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean } = require("graphql");
const { AttendanceCorrectionType } = require("../../types/attendance");
const { decide } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(AttendanceCorrectionType),
  description: "Approves (changing their clock-ins) or declines a correction: the person's manager, or attendance.manage",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    approve: { type: new GraphQLNonNull(GraphQLBoolean) },
    note: { type: GraphQLString, description: "Needed to decline" },
  },
  async resolve(_, { id, approve, note }, context) {
    return decide(await context(), id, approve, note);
  },
};

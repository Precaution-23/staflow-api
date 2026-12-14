const { GraphQLNonNull, GraphQLID } = require("graphql");
const { AttendanceCorrectionType } = require("../../types/attendance");
const { cancel } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(AttendanceCorrectionType),
  description: "Takes back a correction I asked for, before it's decided",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return cancel(await context(), id);
  },
};

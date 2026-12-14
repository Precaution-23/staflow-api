const { GraphQLNonNull, GraphQLList } = require("graphql");
const { AttendanceCorrectionType } = require("../../types/attendance");
const { mine } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AttendanceCorrectionType))),
  description: "Corrections I've asked for in the last 90 days, newest first",
  async resolve(_, __, context) {
    return mine(await context());
  },
};

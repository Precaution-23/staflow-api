const { GraphQLNonNull, GraphQLList, GraphQLString } = require("graphql");
const { AttendanceCorrectionType } = require("../../types/attendance");
const team = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AttendanceCorrectionType))),
  description:
    "Corrections for me to decide (scope mine: sent to me, plus HR's queue for attendance.manage; all: every pending one), or decided in the last 30 days (decided)",
  args: { scope: { type: GraphQLString, description: "mine (default), all or decided" } },
  async resolve(_, { scope }, context) {
    const ctx = await context();
    return scope === "decided" ? team.decided(ctx) : team.toDecide(ctx, scope === "all" ? "all" : "mine");
  },
};

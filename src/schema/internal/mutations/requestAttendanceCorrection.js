const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { AttendanceCorrectionType } = require("../../types/attendance");
const { requestCorrection } = require("../../../helpers/attendanceTeam");

module.exports = {
  type: new GraphQLNonNull(AttendanceCorrectionType),
  description: "Asks my manager (or HR) to fix a day: change a clock-in (entry_id) or add one I missed. Times are HH:MM in the company's time zone",
  args: {
    date: { type: new GraphQLNonNull(GraphQLString) },
    entry_id: { type: GraphQLID },
    clock_in: { type: new GraphQLNonNull(GraphQLString) },
    clock_out: { type: GraphQLString, description: "None: still in (today only)" },
    reason: { type: new GraphQLNonNull(GraphQLString) },
  },
  async resolve(_, args, context) {
    return requestCorrection(await context(), args);
  },
};

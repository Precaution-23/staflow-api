const { GraphQLNonNull, GraphQLFloat, GraphQLString } = require("graphql");
const { AttendanceEntryType } = require("../../types/attendance");
const { clockOut } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(AttendanceEntryType),
  description: "Clocks me out, with where I am from the browser (if it allows). Away from the offices is flagged, or refused if the company doesn't allow it",
  args: {
    latitude: { type: GraphQLFloat },
    longitude: { type: GraphQLFloat },
    accuracy: { type: GraphQLFloat, description: "Metres, from the browser" },
    note: { type: GraphQLString },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    return clockOut(ctx, args, context.ip);
  },
};

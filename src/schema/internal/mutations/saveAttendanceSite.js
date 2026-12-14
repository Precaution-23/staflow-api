const { GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLFloat, GraphQLString, GraphQLBoolean } = require("graphql");
const { AttendanceSiteType } = require("../../types/attendance");
const { saveSite } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(AttendanceSiteType),
  description: "Adds an office, or changes one when id is sent (attendance.settings)",
  args: {
    id: { type: GraphQLID },
    name: { type: GraphQLString },
    latitude: { type: GraphQLFloat },
    longitude: { type: GraphQLFloat },
    radius_m: { type: GraphQLInt, description: "Metres; 150 if not sent" },
    active: { type: GraphQLBoolean },
  },
  async resolve(_, args, context) {
    (await context()).need("attendance.settings", "change the offices");
    return saveSite(args);
  },
};

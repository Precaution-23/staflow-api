const { GraphQLNonNull, GraphQLList } = require("graphql");
const { AttendanceSiteType } = require("../../types/attendance");
const { sites } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AttendanceSiteType))),
  description: "The offices people clock in at (attendance.settings)",
  async resolve(_, __, context) {
    (await context()).need("attendance.settings", "see the offices");
    return sites();
  },
};

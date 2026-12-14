const { GraphQLNonNull } = require("graphql");
const { AttendanceSettingsType } = require("../../types/attendance");
const { settings } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(AttendanceSettingsType),
  description: "Work hours, lateness grace and whether people can clock in away. Office networks only for attendance.settings",
  async resolve(_, __, context) {
    await context();
    return settings();
  },
};

const { GraphQLNonNull, GraphQLList, GraphQLInt, GraphQLString, GraphQLBoolean } = require("graphql");
const { AttendanceSettingsType } = require("../../types/attendance");
const { updateSettings } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(AttendanceSettingsType),
  description: "Changes work hours, grace, clocking in away and office networks (attendance.settings). Only what's sent changes.",
  args: {
    start_time: { type: GraphQLString, description: "HH:MM" },
    end_time: { type: GraphQLString, description: "HH:MM" },
    grace_minutes: { type: GraphQLInt },
    allow_away: { type: GraphQLBoolean },
    manager_digest: { type: GraphQLBoolean, description: "The morning email to managers and HR" },
    office_networks: { type: new GraphQLList(new GraphQLNonNull(GraphQLString)), description: "IP addresses or CIDR ranges" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("attendance.settings", "change attendance settings");
    return updateSettings(args, ctx.user.id);
  },
};

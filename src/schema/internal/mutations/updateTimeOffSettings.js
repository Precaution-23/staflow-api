const { GraphQLNonNull, GraphQLList, GraphQLInt, GraphQLString, GraphQLBoolean } = require("graphql");
const { TimeOffSettingsType } = require("../../types/timeOff");
const { settings } = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");

module.exports = {
  type: new GraphQLNonNull(TimeOffSettingsType),
  description: "Changes the working week, the leave year and approval steps (timeoff.settings). Only what's sent changes.",
  args: {
    working_days: { type: new GraphQLList(new GraphQLNonNull(GraphQLInt)), description: "ISO weekdays: 1 Monday … 7 Sunday" },
    leave_year: { type: GraphQLString, description: "anniversary or calendar" },
    two_step: { type: GraphQLBoolean, description: "HR confirms after the manager approves" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change time off settings");
    const values = { updated_by: ctx.user.id };
    const errors = [];
    if (args.working_days != null) {
      const days = [...new Set(args.working_days)].sort();
      if (!days.length) errors.push({ field: "working_days", message: "Choose at least one working day" });
      else if (days.some((d) => d < 1 || d > 7)) errors.push({ field: "working_days", message: "Choose days of the week" });
      else values.working_days = days;
    }
    if (args.leave_year != null) {
      if (!["anniversary", "calendar"].includes(args.leave_year)) errors.push({ field: "leave_year", message: "Choose how the leave year runs" });
      else values.leave_year = args.leave_year;
    }
    if (args.two_step != null) values.two_step = !!args.two_step;
    if (errors.length) throw new RequestError(errors);
    return (await settings()).update(values);
  },
};

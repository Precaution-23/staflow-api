const { GraphQLNonNull, GraphQLList, GraphQLString, GraphQLID, GraphQLBoolean } = require("graphql");
const { AbsenceType } = require("../../types/timeOff");
const { absences } = require("../../../helpers/timeOffTeam");
const { day } = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AbsenceType))),
  description:
    "Who's off between two dates (inclusive). Everyone sees approved leave; the person, their manager and HR also see pending requests and the leave type.",
  args: {
    start_date: { type: new GraphQLNonNull(GraphQLString) },
    end_date: { type: new GraphQLNonNull(GraphQLString) },
    department_id: { type: GraphQLID, description: "Includes the departments under it" },
    include_pending: { type: GraphQLBoolean, defaultValue: true },
  },
  async resolve(_, args, context) {
    const viewer = await context();
    const start = day(args.start_date);
    const end = day(args.end_date);
    if (!start.isValid() || !end.isValid()) throw new Error("Dates must be YYYY-MM-DD");
    if (end.isBefore(start)) throw new Error("The end date can't be before the start date");
    if (end.diff(start, "days") > 400) throw new Error("Choose at most a year");
    return absences(viewer, {
      start: args.start_date,
      end: args.end_date,
      departmentId: args.department_id || null,
      includePending: args.include_pending !== false,
    });
  },
};

const { GraphQLNonNull, GraphQLList, GraphQLString } = require("graphql");
const { AttendanceDayType } = require("../../types/attendance");
const { days } = require("../../../helpers/attendance");
const RequestError = require("../../../utils/RequestError");

const DATE = /^\d{4}-\d{2}-\d{2}$/;

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(AttendanceDayType))),
  description: "My days with clock-ins between two dates (at most a year), newest first",
  args: { from: { type: new GraphQLNonNull(GraphQLString) }, to: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { from, to }, context) {
    const ctx = await context();
    if (!DATE.test(from) || !DATE.test(to) || from > to) throw new RequestError([{ field: "from", message: "Choose a date range" }]);
    if ((new Date(to) - new Date(from)) / 86400000 > 366) throw new RequestError([{ field: "from", message: "Choose a year or less" }]);
    return days(ctx.user.id, ctx.company, { from, to });
  },
};

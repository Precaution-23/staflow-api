const { GraphQLNonNull } = require("graphql");
const { AttendanceNowType } = require("../../types/attendance");
const { now } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(AttendanceNowType),
  description: "Whether I'm clocked in, and today so far",
  async resolve(_, __, context) {
    const ctx = await context();
    return now(ctx.user.id, ctx.company);
  },
};

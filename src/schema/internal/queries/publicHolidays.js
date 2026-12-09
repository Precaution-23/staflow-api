const { GraphQLNonNull, GraphQLList, GraphQLInt } = require("graphql");
const { HolidayType } = require("../../types/timeOff");
const { holidaysBetween } = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(HolidayType))),
  description: "The public holidays in a year, by date. Everyone can see them.",
  args: { year: { type: new GraphQLNonNull(GraphQLInt) } },
  async resolve(_, { year }, context) {
    await context();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Choose a year from 2000 to 2100");
    return holidaysBetween(`${year}-01-01`, `${year}-12-31`);
  },
};

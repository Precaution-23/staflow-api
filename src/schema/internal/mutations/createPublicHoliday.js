const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const { HolidayType } = require("../../types/timeOff");
const { checkHoliday } = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(HolidayType),
  description: "Adds a public holiday (timeoff.settings). recurring (default): every year from this date's year.",
  args: {
    date: { type: new GraphQLNonNull(GraphQLString) },
    name: { type: new GraphQLNonNull(GraphQLString) },
    recurring: { type: GraphQLBoolean },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change public holidays");
    const { values, errors } = await checkHoliday(args);
    if (errors.length) throw new RequestError(errors);
    const h = await models.PublicHoliday.create(values);
    return { id: h.id, date: h.date, name: h.name, recurring: h.recurring, starts_on: h.date };
  },
};

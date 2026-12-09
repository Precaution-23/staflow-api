const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean } = require("graphql");
const { HolidayType } = require("../../types/timeOff");
const { checkHoliday } = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(HolidayType),
  description: "Changes a public holiday (timeoff.settings). Moving a repeating one keeps its first year, so earlier years keep it.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    date: { type: GraphQLString },
    name: { type: GraphQLString },
    recurring: { type: GraphQLBoolean },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change public holidays");
    const holiday = await models.PublicHoliday.findByPk(args.id);
    if (!holiday) throw new Error("Holiday not found");
    const { values, errors } = await checkHoliday(args, { holiday });
    if (errors.length) throw new RequestError(errors);
    const h = await holiday.update(values);
    return { id: h.id, date: h.date, name: h.name, recurring: h.recurring, starts_on: h.date };
  },
};

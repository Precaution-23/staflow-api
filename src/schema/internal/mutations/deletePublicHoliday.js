const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes a public holiday, every year of it if it repeats (timeoff.settings). Requests already made keep their days.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change public holidays");
    const holiday = await models.PublicHoliday.findByPk(id);
    if (!holiday) throw new Error("Holiday not found");
    await holiday.destroy();
    return true;
  },
};

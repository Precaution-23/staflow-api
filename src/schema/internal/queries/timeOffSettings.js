const { GraphQLNonNull } = require("graphql");
const { TimeOffSettingsType } = require("../../types/timeOff");
const { settings } = require("../../../helpers/timeOff");

module.exports = {
  type: new GraphQLNonNull(TimeOffSettingsType),
  description: "The working week, how the leave year runs and whether HR confirms after managers. Everyone can see them.",
  async resolve(_, __, context) {
    await context();
    return settings();
  },
};

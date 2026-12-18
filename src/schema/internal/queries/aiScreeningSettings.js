const { GraphQLNonNull } = require("graphql");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const aiScreening = require("../../../helpers/aiScreening");

module.exports = {
  type: new GraphQLNonNull(T.AiScreeningSettingsType),
  description: "Whether AI screening is on, who agreed to it, and this month's checks. HR only",
  async resolve(_, __, context) {
    const { user } = await needHR(context, "see AI screening settings");
    return aiScreening.settings(user.company_id);
  },
};

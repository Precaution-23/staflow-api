const { GraphQLNonNull, GraphQLBoolean } = require("graphql");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const aiScreening = require("../../../helpers/aiScreening");

module.exports = {
  type: new GraphQLNonNull(T.AiScreeningSettingsType),
  description: "Turns AI screening of candidates on or off. Turning it on needs agree: true, which records who agreed and when. HR only",
  args: { enabled: { type: new GraphQLNonNull(GraphQLBoolean) }, agree: { type: GraphQLBoolean } },
  async resolve(_, args, context) {
    const { ctx } = await needHR(context, "change AI screening");
    return aiScreening.setEnabled(ctx, args);
  },
};

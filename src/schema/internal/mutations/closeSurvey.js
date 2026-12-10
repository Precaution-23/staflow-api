const g = require("graphql");
const T = require("../../types/surveys");
const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(T.SurveyType),
  description: "Closes an open survey. Needs surveys.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    return surveys.close(await context(), args.id);
  },
};

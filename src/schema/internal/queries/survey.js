const g = require("graphql");
const T = require("../../types/surveys");
const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(T.SurveyType),
  description: "One survey you can see",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    return surveys.find(await context(), id);
  },
};

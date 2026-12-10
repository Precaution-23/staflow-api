const g = require("graphql");
const T = require("../../types/surveys");
const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(T.SurveyType),
  description: "Answers an open survey, once",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, answers: { type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.SurveyAnswerInput))) } },
  async resolve(_, args, context) {
    return surveys.respond(await context(), args.id, args.answers);
  },
};

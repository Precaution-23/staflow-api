const g = require("graphql");
const T = require("../../types/surveys");
const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.SurveyType))),
  description: "scope mine (the default): open and closed surveys for you. scope manage: every survey (surveys.manage).",
  args: { scope: { type: g.GraphQLString, defaultValue: "mine" } },
  async resolve(_, args, context) {
    return surveys.list(await context(), args);
  },
};

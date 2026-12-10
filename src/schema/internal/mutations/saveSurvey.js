const g = require("graphql");
const T = require("../../types/surveys");
const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(T.SurveyType),
  description: "Writes a new survey (a draft; no id) or changes one. Questions, who it's for and anonymity only change while it's a draft. Needs surveys.manage.",
  args: { id: { type: g.GraphQLID }, input: { type: new g.GraphQLNonNull(T.SurveyInput) } },
  async resolve(_, args, context) {
    return surveys.save(await context(), args.id, args.input);
  },
};

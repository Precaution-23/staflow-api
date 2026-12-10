const g = require("graphql");
const T = require("../../types/surveys");
const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(T.SurveyResultsType),
  description: "A survey's results, optionally for one department and those under it (surveys.manage). Anonymous surveys never say who answered what.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, department_id: { type: g.GraphQLID } },
  async resolve(_, { id, department_id }, context) {
    return surveys.results(await context(), id, department_id);
  },
};

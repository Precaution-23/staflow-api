const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.PerformanceRosterRowType))),
  description:
    "People and their agreement for a year. scope team: the people you manage; all: everyone (performance.manage). status: none (no agreement) | draft | sent | active | completed.",
  args: {
    year: { type: new g.GraphQLNonNull(g.GraphQLInt) },
    scope: { type: g.GraphQLString, defaultValue: "team" },
    status: { type: g.GraphQLString },
    search: { type: g.GraphQLString },
    department_id: { type: g.GraphQLID },
  },
  async resolve(_, args, context) {
    return p.roster(await context(), args);
  },
};

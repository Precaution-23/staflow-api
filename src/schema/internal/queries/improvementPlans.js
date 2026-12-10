const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.ImprovementPlanType))),
  description: "Improvement plans. scope mine: yours; team: where you're the manager; all: everyone's (performance.manage).",
  args: { scope: { type: g.GraphQLString, defaultValue: "mine" }, status: { type: g.GraphQLString }, employee_id: { type: g.GraphQLID } },
  async resolve(_, args, context) {
    return p.plans(await context(), args);
  },
};

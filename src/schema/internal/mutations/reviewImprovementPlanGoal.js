const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.ImprovementPlanGoalType),
  description: "Progress (0 to 100) and the result so far on a goal, while the plan runs.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, progress: { type: g.GraphQLInt }, actual_result: { type: g.GraphQLString } },
  async resolve(_, { id, ...args }, context) {
    const ctx = await context();
    const goal = await models.ImprovementPlanGoal.findByPk(id);
    if (!goal) throw new Error("This goal doesn't exist");
    return p.reviewGoal(ctx, goal, args);
  },
};

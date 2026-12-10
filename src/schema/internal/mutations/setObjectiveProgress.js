const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceObjectiveType),
  description: "Progress on an objective, 0 to 100. The person or their manager, once agreed.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, progress: { type: new g.GraphQLNonNull(g.GraphQLInt) } },
  async resolve(_, { id, progress }, context) {
    const ctx = await context();
    const o = await models.PerformanceObjective.findByPk(id);
    if (!o) throw new Error("This objective doesn't exist");
    await p.setProgress(ctx, o, progress);
    return p.objectiveView(ctx, await p.agreementFor(ctx, o.agreement_id), o);
  },
};

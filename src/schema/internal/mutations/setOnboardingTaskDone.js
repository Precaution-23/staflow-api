const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTaskType),
  description: "Ticks or unticks a task: whoever it's given to, or anyone with onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, done: { type: new g.GraphQLNonNull(g.GraphQLBoolean) } },
  async resolve(_, { id, done }, context) {
    const ctx = await context();
    const task = await models.OnboardingTask.findByPk(id);
    if (!task) throw new Error("Task not found");
    await o.openFor(ctx, task.onboarding_id);
    return o.setTaskDone(ctx, task, done);
  },
};

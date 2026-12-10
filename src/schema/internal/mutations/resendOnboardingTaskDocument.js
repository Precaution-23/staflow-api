const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTaskType),
  description: "Sends a task's document again, after it was declined, cancelled or couldn't be sent. Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    const ctx = await context();
    const task = await models.OnboardingTask.findByPk(args.id);
    if (!task) throw new Error("Task not found");
    await o.needFor(ctx, task.onboarding_id);
    return o.resendTaskDocument(ctx, task);
  },
};

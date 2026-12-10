const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTaskType),
  description: "Changes a task on one hire's checklist. Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.OnboardingTaskInput) } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("onboarding.manage", "change checklists");
    const task = await models.OnboardingTask.findByPk(args.id);
    if (!task) throw new Error("Task not found");
    return o.updateTask(ctx, task, args.input);
  },
};

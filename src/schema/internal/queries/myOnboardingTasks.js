const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { sequelize, models } = require("../../../../database/models");

const { Op } = require("sequelize");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.OnboardingTaskType))),
  description: "Tasks given to you in other people's onboarding, still to do (or done=true: done), soonest due first.",
  args: { done: { type: g.GraphQLBoolean } },
  async resolve(_, { done }, context) {
    const ctx = await context();
    return models.OnboardingTask.findAll({
      where: { assignee_user_id: ctx.user.id, done_at: done ? { [Op.ne]: null } : null },
      include: [{ association: "onboarding", where: { status: done ? ["active", "completed"] : "active", user_id: { [Op.ne]: ctx.user.id } } }],
      order: done ? [["done_at", "DESC"]] : [[sequelize.literal('"OnboardingTask"."due_date" IS NULL'), "ASC"], ["due_date", "ASC"], ["id", "ASC"]],
      limit: 200,
    });
  },
};

const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

const { Op } = require("sequelize");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLInt),
  description: "Onboarding tasks you still have to do: yours as a new hire and those for others",
  async resolve(_, __, context) {
    const ctx = await context();
    return models.OnboardingTask.count({
      where: { assignee_user_id: ctx.user.id, done_at: null, signing_template_id: null },
      include: [{ association: "onboarding", where: { status: "active" } }],
    });
  },
};

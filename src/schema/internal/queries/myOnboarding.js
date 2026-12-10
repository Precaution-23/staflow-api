const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: T.OnboardingType,
  description: "Your own onboarding: the one going on, else the latest finished; empty if you've none.",
  async resolve(_, __, context) {
    const ctx = await context();
    return (
      (await models.Onboarding.findOne({ where: { kind: "onboarding", user_id: ctx.user.id, status: "active" } })) ??
      (await models.Onboarding.findOne({ where: { kind: "onboarding", user_id: ctx.user.id, status: "completed" }, order: [["completed_at", "DESC"]] }))
    );
  },
};

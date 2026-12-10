const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Deletes a checklist template; onboarding started from it keeps its tasks. Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const template = await models.OnboardingTemplate.findByPk(id);
    if (!template) throw new Error("Checklist not found");
    o.needManage(ctx, template.kind, "change checklist templates");
    await template.destroy();
    return true;
  },
};

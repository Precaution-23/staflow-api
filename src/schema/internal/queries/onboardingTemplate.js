const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTemplateType),
  description: "One checklist template. Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const template = await models.OnboardingTemplate.findByPk(id);
    if (!template) throw new Error("Checklist not found");
    o.needManage(ctx, template.kind, "see checklist templates");
    return template;
  },
};

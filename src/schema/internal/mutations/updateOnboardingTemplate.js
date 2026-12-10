const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTemplateType),
  description: "Changes a checklist template; onboarding already started keeps its own tasks. Needs onboarding.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.OnboardingTemplateInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    const template = await models.OnboardingTemplate.findByPk(id);
    if (!template) throw new Error("Checklist not found");
    o.needManage(ctx, template.kind, "change checklist templates");
    return o.saveTemplate(template, input);
  },
};

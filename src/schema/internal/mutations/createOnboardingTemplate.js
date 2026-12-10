const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTemplateType),
  description: "Adds a checklist template. Needs onboarding.manage.",
  args: { input: { type: new g.GraphQLNonNull(T.OnboardingTemplateInput) } },
  async resolve(_, { input }, context) {
    (await context()).need("onboarding.manage", "change checklist templates");
    return o.saveTemplate(null, input);
  },
};

const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingTemplateType),
  description: "Adds a checklist template, for onboarding or offboarding. Needs onboarding.manage or offboarding.manage.",
  args: {
    input: { type: new g.GraphQLNonNull(T.OnboardingTemplateInput) },
    kind: { type: g.GraphQLString, description: "onboarding (default) or offboarding" },
  },
  async resolve(_, { input, kind }, context) {
    const ctx = await context();
    const theKind = o.checkKind(kind);
    o.needManage(ctx, theKind, "change checklist templates");
    return o.saveTemplate(null, input, theKind);
  },
};

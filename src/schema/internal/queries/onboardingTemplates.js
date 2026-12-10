const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.OnboardingTemplateType))),
  description: "Checklist templates, by name. Needs onboarding.manage.",
  async resolve(_, __, context) {
    (await context()).need("onboarding.manage", "see checklist templates");
    return models.OnboardingTemplate.findAll({ order: [["name", "ASC"]] });
  },
};

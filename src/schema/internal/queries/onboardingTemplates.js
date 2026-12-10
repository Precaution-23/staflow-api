const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.OnboardingTemplateType))),
  description: "Checklist templates, by name. Needs onboarding.manage.",
  args: { kind: { type: g.GraphQLString, description: "onboarding (default) or offboarding" } },
  async resolve(_, { kind }, context) {
    const theKind = o.checkKind(kind);
    o.needManage(await context(), theKind, "see checklist templates");
    return models.OnboardingTemplate.findAll({ where: { kind: theKind }, order: [["name", "ASC"]] });
  },
};

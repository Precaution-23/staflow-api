const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { models } = require("../../../../database/models");

const { autoSendProblem } = require("../../../helpers/signing");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.OnboardingSigningTemplateType))),
  description: "Signing templates, each with why onboarding can't send it (if it can't). Needs onboarding.manage.",
  async resolve(_, __, context) {
    const ctx = await context();
    if (!ctx.can("offboarding.manage")) ctx.need("onboarding.manage", "choose documents for checklists");
    const templates = await models.SigningRequest.findAll({ where: { status: "template" }, order: [["title", "ASC"]] });
    return templates.map((t) => ({ id: t.id, title: t.title, problem: autoSendProblem(t) }));
  },
};

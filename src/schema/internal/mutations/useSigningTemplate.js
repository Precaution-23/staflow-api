const { GraphQLNonNull, GraphQLID } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Starts a draft from a template. Needs signing.send.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("signing.send", "send documents for signing");
    const template = await models.SigningRequest.findByPk(id);
    if (!template || template.status !== "template") throw new Error("Template not found");
    return s.copySetup(ctx, template, "draft");
  },
};

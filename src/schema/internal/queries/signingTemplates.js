const { GraphQLNonNull, GraphQLList } = require("graphql");
const { SigningRequestType } = require("../../types/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SigningRequestType))),
  description: "Signing templates, by name. Needs signing.send.",
  async resolve(_, __, context) {
    const ctx = await context();
    ctx.need("signing.send", "use signing templates");
    return models.SigningRequest.findAll({ where: { status: "template" }, order: [["title", "ASC"]] });
  },
};

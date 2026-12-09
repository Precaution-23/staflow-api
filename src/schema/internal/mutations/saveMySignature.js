const { GraphQLNonNull, GraphQLString } = require("graphql");
const { UserSignatureType } = require("../../types/signing");
const s = require("../../../helpers/signing");

module.exports = {
  type: new GraphQLNonNull(UserSignatureType),
  description: "Saves (or with an empty value, clears) your signature and initials, PNG data URLs",
  args: { signature: { type: GraphQLString }, initials: { type: GraphQLString } },
  async resolve(_, args, context) {
    const ctx = await context();
    return s.saveSignature(ctx.user.id, args);
  },
};

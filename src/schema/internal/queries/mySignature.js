const { UserSignatureType } = require("../../types/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: UserSignatureType,
  description: "Your saved signature and initials, if you saved them",
  async resolve(_, __, context) {
    const ctx = await context();
    return models.UserSignature.findOne({ where: { user_id: ctx.user.id } });
  },
};

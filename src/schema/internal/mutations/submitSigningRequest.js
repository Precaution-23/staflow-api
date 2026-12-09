const { GraphQLNonNull, GraphQLID, GraphQLBoolean, GraphQLList } = require("graphql");
const { SigningRequestType, SigningValueInput } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description: "Finishes your part: the values for your fields. save_signature keeps your signature and initials for next time.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    values: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SigningValueInput))) },
    save_signature: { type: GraphQLBoolean },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const { request, signer } = await s.openFor(ctx, args.id);
    if (!signer) throw new Error("This document wasn't sent to you");
    const meta = { ip: context.ip, userAgent: context.userAgent };
    const result = await s.submitValues(ctx, request, signer, args.values, meta);
    if (args.save_signature) {
      const fields = await models.SigningField.findAll({ where: { request_id: request.id, role_key: signer.role_key } });
      const latest = (type) => fields.find((f) => f.type === type && f.value)?.value;
      const saved = {};
      if (latest("signature")) saved.signature = latest("signature");
      if (latest("initials")) saved.initials = latest("initials");
      if (Object.keys(saved).length) await s.saveSignature(ctx.user.id, saved).catch(() => {});
    }
    return result;
  },
};

const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { SigningRequestType, SigningRoleInput, SigningFieldInput } = require("../../types/signing");
const s = require("../../../helpers/signing");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(SigningRequestType),
  description:
    "Changes a draft or template: settings, and its parts and fields (sent together, they replace what's there). Needs signing.send.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    title: { type: GraphQLString },
    message: { type: GraphQLString },
    due_date: { type: GraphQLString, description: "YYYY-MM-DD; empty for none" },
    signing_order: { type: GraphQLString, description: "in_order | any_order" },
    allow_decline: { type: GraphQLBoolean },
    roles: { type: new GraphQLList(new GraphQLNonNull(SigningRoleInput)) },
    fields: { type: new GraphQLList(new GraphQLNonNull(SigningFieldInput)) },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("signing.send", "change documents for signing");
    const request = await models.SigningRequest.findByPk(args.id);
    if (!request) throw new Error("Document not found");
    if (!["draft", "template"].includes(request.status)) throw new Error("It's been sent, so it can't be changed");
    const values = s.checkSettings(args);
    if (request.status === "template") delete values.due_date;

    let roles = null;
    let fields = null;
    if (args.roles || args.fields) {
      if (!args.roles || !args.fields) throw new Error("Send the parts and the fields together");
      roles = s.checkRoles(args.roles);
      fields = s.checkFields(args.fields, roles, request.pages);
    }

    await sequelize.transaction(async (transaction) => {
      await request.update({ ...values, ...(roles ? { roles } : {}) }, { transaction });
      if (fields) {
        await models.SigningField.destroy({ where: { request_id: request.id }, transaction });
        await models.SigningField.bulkCreate(
          fields.map((f) => ({ ...f, company_id: request.company_id, request_id: request.id })),
          { transaction },
        );
      }
    });
    return request.reload();
  },
};

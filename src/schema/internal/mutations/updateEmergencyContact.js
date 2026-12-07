const { GraphQLNonNull, GraphQLString, GraphQLID, GraphQLBoolean } = require("graphql");
const { EmergencyContactType } = require("../../types/people");
const { canSeePersonal, checkEmergencyContact } = require("../../../helpers/people");
const RequestError = require("../../../utils/RequestError");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(EmergencyContactType),
  description: "Changes an emergency contact (send every field)",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    name: { type: new GraphQLNonNull(GraphQLString) },
    relationship: { type: new GraphQLNonNull(GraphQLString) },
    phone: { type: new GraphQLNonNull(GraphQLString) },
    alt_phone: { type: GraphQLString },
    email: { type: GraphQLString },
    address: { type: GraphQLString },
    is_primary: { type: GraphQLBoolean },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const { EmergencyContact } = models;
    const contact = await EmergencyContact.findByPk(args.id);
    if (!contact || !canSeePersonal(ctx, contact.user_id)) throw new Error("Contact not found");
    const { values, errors } = checkEmergencyContact(args);
    if (errors.length) throw new RequestError(errors);

    return sequelize.transaction(async (transaction) => {
      if (args.is_primary && !contact.is_primary) {
        await EmergencyContact.update({ is_primary: false }, { where: { user_id: contact.user_id }, transaction });
        values.is_primary = true;
      }
      return contact.update(values, { transaction });
    });
  },
};

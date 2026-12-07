const { GraphQLNonNull, GraphQLString, GraphQLID, GraphQLBoolean } = require("graphql");
const { EmergencyContactType } = require("../../types/people");
const { targetPerson, checkEmergencyContact } = require("../../../helpers/people");
const RequestError = require("../../../utils/RequestError");
const { sequelize, models } = require("../../../../database/models");

const MAX = 5;

module.exports = {
  type: new GraphQLNonNull(EmergencyContactType),
  description: `Adds an emergency contact (up to ${MAX}): your own, or anyone's for HR. The first is the main one.`,
  args: {
    user_id: { type: GraphQLID },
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
    const user = await targetPerson(ctx, args.user_id);
    const { values, errors } = checkEmergencyContact(args);
    if (errors.length) throw new RequestError(errors);
    const { EmergencyContact } = models;
    const count = await EmergencyContact.count({ where: { user_id: user.id } });
    if (count >= MAX) throw new Error(`Add up to ${MAX} emergency contacts`);

    return sequelize.transaction(async (transaction) => {
      const primary = !count || !!args.is_primary;
      if (primary && count) {
        await EmergencyContact.update({ is_primary: false }, { where: { user_id: user.id }, transaction });
      }
      return EmergencyContact.create({ ...values, user_id: user.id, is_primary: primary }, { transaction });
    });
  },
};

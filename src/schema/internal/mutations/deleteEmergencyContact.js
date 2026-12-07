const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { canSeePersonal } = require("../../../helpers/people");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Removes an emergency contact; if it was the main one, the next becomes main",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    const { EmergencyContact } = models;
    const contact = await EmergencyContact.findByPk(id);
    if (!contact || !canSeePersonal(ctx, contact.user_id)) throw new Error("Contact not found");
    await sequelize.transaction(async (transaction) => {
      await contact.destroy({ transaction });
      if (contact.is_primary) {
        const next = await EmergencyContact.findOne({
          where: { user_id: contact.user_id },
          order: [["createdAt", "ASC"]],
          transaction,
        });
        if (next) await next.update({ is_primary: true }, { transaction });
      }
    });
    return true;
  },
};

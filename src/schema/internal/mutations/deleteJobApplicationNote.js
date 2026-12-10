const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");

module.exports = {
  type: GraphQLBoolean,
  description: "Delete a note. Only the person who wrote it can delete it",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    const { user } = await who(context);
    const note = await models.JobApplicationNote.findByPk(args.id);
    if (!note) throw new Error("Note not found");
    if (`${note.author_id}` !== `${user.id}`) throw new Error("You can only delete notes you wrote");
    await note.destroy();
    return true;
  },
};

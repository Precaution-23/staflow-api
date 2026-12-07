const { GraphQLNonNull, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { deleteFile } = require("../../../helpers/files");
const { targetPerson } = require("../../../helpers/people");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "Removes a profile photo: your own, or anyone's for HR",
  args: { user_id: { type: GraphQLID } },
  async resolve(_, args, context) {
    const ctx = await context();
    const user = await targetPerson(ctx, args.user_id);
    const old = user.avatar_file_id;
    if (!old) return user;
    await user.update({ avatar_file_id: null });
    await deleteFile(await models.File.findByPk(old)).catch(() => {});
    return user;
  },
};

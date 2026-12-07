const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { storeImage, deleteFile } = require("../../../helpers/files");
const { targetPerson } = require("../../../helpers/people");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "Sets a profile photo (PNG, JPG or WebP, base64): your own, or anyone's for HR",
  args: {
    user_id: { type: GraphQLID, description: "HR only; leave out for your own" },
    file_name: { type: new GraphQLNonNull(GraphQLString) },
    file_type: { type: new GraphQLNonNull(GraphQLString) },
    data: { type: new GraphQLNonNull(GraphQLString) },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const user = await targetPerson(ctx, args.user_id);
    const file = await storeImage(ctx, "avatar", args, user.id);
    const old = user.avatar_file_id;
    await user.update({ avatar_file_id: file.id });
    if (old) await deleteFile(await models.File.findByPk(old)).catch(() => {});
    return user;
  },
};

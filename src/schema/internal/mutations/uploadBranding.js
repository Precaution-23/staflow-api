const { GraphQLNonNull, GraphQLString } = require("graphql");
const { CompanyType } = require("../../types/company");
const { storeImage, deleteFile } = require("../../../helpers/files");
const { models } = require("../../../../database/models");

// Which company column each kind fills
const KINDS = { logo: "logo_file_id", icon: "icon_file_id", login_photo: "login_photo_file_id" };

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description:
    "HR uploads the logo (wide), icon (square; also makes the favicon) or sign-in photo. PNG, JPG, WebP or SVG (logo and icon), base64.",
  args: {
    kind: { type: new GraphQLNonNull(GraphQLString), description: "logo, icon or login_photo" },
    file_name: { type: new GraphQLNonNull(GraphQLString) },
    file_type: { type: new GraphQLNonNull(GraphQLString) },
    data: { type: new GraphQLNonNull(GraphQLString), description: "Base64 or a data URL" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const column = KINDS[args.kind];
    if (!column) throw new Error("Choose logo, icon or login_photo");
    const file = await storeImage(ctx, args.kind, args);

    const { File } = models;
    const company = ctx.company;
    const old = [company[column]];
    const values = { [column]: file.id };
    if (args.kind === "icon") {
      old.push(company.favicon_file_id);
      values.favicon_file_id = file.favicon.id;
    }
    if (args.kind === "login_photo") values.login_background = "photo";
    await company.update(values);

    // The old files go once the new ones are in place
    for (const id of old.filter(Boolean)) await deleteFile(await File.findByPk(id)).catch(() => {});
    return company;
  },
};

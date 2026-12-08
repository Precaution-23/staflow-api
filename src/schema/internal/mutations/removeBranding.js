const { GraphQLNonNull, GraphQLString } = require("graphql");
const { CompanyType } = require("../../types/company");
const { deleteFile } = require("../../../helpers/files");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description: "HR removes the logo, icon (and favicon) or sign-in photo",
  args: { kind: { type: new GraphQLNonNull(GraphQLString), description: "logo, icon or login_photo" } },
  async resolve(_, { kind }, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change branding");
    const company = ctx.company;
    const columns = { logo: ["logo_file_id"], icon: ["icon_file_id", "favicon_file_id"], login_photo: ["login_photo_file_id"] }[kind];
    if (!columns) throw new Error("Choose logo, icon or login_photo");

    const ids = columns.map((c) => company[c]).filter(Boolean);
    const values = Object.fromEntries(columns.map((c) => [c, null]));
    if (kind === "login_photo" && company.login_background === "photo") values.login_background = "dots_waves";
    await company.update(values);
    for (const id of ids) await deleteFile(await models.File.findByPk(id)).catch(() => {});
    return company;
  },
};

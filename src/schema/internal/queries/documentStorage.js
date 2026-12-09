const { GraphQLNonNull, GraphQLList } = require("graphql");
const { StorageUseType } = require("../../types/documents");
const { storageUsed } = require("../../../helpers/documents");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(StorageUseType))),
  description: "How much storage the company uses, by kind of file (documents.manage or company.settings)",
  async resolve(_, __, context) {
    const ctx = await context();
    if (!ctx.can("documents.manage") && !ctx.can("company.settings")) ctx.need("documents.manage", "see storage use");
    return storageUsed();
  },
};

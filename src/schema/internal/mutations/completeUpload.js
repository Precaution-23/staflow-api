const { GraphQLNonNull, GraphQLID } = require("graphql");
const { FileType } = require("../../types/files");
const { completeUpload } = require("../../../helpers/files");

module.exports = {
  type: new GraphQLNonNull(FileType),
  description: "Finishes a direct upload: checks the file that arrived and marks it ready",
  args: { file_id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { file_id }, context) {
    const ctx = await context();
    return completeUpload(ctx, file_id);
  },
};

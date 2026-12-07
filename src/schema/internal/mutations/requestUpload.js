const { GraphQLNonNull, GraphQLString, GraphQLInt, GraphQLID } = require("graphql");
const { UploadTicketType } = require("../../types/files");
const { requestUpload } = require("../../../helpers/files");

module.exports = {
  type: new GraphQLNonNull(UploadTicketType),
  description:
    "Starts a direct upload of a document: returns a short-lived link to PUT the file to. Then call completeUpload.",
  args: {
    area: { type: new GraphQLNonNull(GraphQLString), description: "What it's for, e.g. document" },
    file_name: { type: new GraphQLNonNull(GraphQLString) },
    file_type: { type: new GraphQLNonNull(GraphQLString) },
    size: { type: new GraphQLNonNull(GraphQLInt), description: "Bytes" },
    owner_id: { type: GraphQLID, description: "Whose it is (HR only); leave out for your own" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const { file, upload } = await requestUpload(ctx, args);
    return { file, ...upload };
  },
};

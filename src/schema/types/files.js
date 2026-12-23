const {
  GraphQLObjectType,
  GraphQLNonNull,
  GraphQLID,
  GraphQLInt,
  GraphQLString,
} = require("graphql");
const { GraphQLJSONObject } = require("graphql-type-json");
const { fileUrl, canRead } = require("../../helpers/files");

const FileType = new GraphQLObjectType({
  name: "File",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    area: { type: new GraphQLNonNull(GraphQLString) },
    original_name: { type: new GraphQLNonNull(GraphQLString) },
    content_type: { type: new GraphQLNonNull(GraphQLString) },
    size: { type: new GraphQLNonNull(GraphQLInt) },
    status: { type: new GraphQLNonNull(GraphQLString) },
    createdAt: { type: new GraphQLNonNull(GraphQLString), resolve: (f) => f.createdAt.toISOString() },
    url: {
      type: GraphQLString,
      description: "Branding: a permanent link. Anything else: a link that works for 15 minutes.",
      async resolve(file, _, context) {
        if (file.bucket === "public") return fileUrl(file);
        // (whileEnded: signing in to the page that says the subscription has
        // ended shows their photo; any other file's parent refuses first)
        const ctx = await context({ whileEnded: true });
        return canRead(ctx, file) ? fileUrl(file) : null;
      },
    },
  }),
});

const UploadTicketType = new GraphQLObjectType({
  name: "UploadTicket",
  description: "Where to send a file: PUT it to url with these headers, then call completeUpload",
  fields: () => ({
    file: { type: new GraphQLNonNull(FileType) },
    url: { type: new GraphQLNonNull(GraphQLString) },
    method: { type: new GraphQLNonNull(GraphQLString) },
    headers: { type: new GraphQLNonNull(GraphQLJSONObject) },
  }),
});

module.exports = { FileType, UploadTicketType };

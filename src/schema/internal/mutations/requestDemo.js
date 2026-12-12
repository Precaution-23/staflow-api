const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const demos = require("../../../helpers/demos");

const s = { type: GraphQLString };

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Asks the StaFlow team for a demo (the public site's form). Anyone may call it; limited per IP",
  args: {
    name: { type: new GraphQLNonNull(GraphQLString) },
    email: { type: new GraphQLNonNull(GraphQLString) },
    phone: s,
    company_name: { type: new GraphQLNonNull(GraphQLString) },
    team_size: { type: new GraphQLNonNull(GraphQLString), description: "1-20, 21-50, 51-100, 101-250, 251-500 or 500+" },
    preferred_time: s,
    message: s,
    website: { ...s, description: "Leave empty (a trap for bots)" },
  },
  resolve: (_, args, context) => demos.request(args, { ip: context.ip }),
};

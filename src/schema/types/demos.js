const { GraphQLObjectType, GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };

const DemoRequestType = new GraphQLObjectType({
  name: "DemoRequest",
  description: "Someone who asked for a demo on the public site",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    name: nnStr,
    email: nnStr,
    phone: str,
    company_name: nnStr,
    team_size: nnStr,
    preferred_time: str,
    message: str,
    status: { ...nnStr, description: "new, contacted, booked or closed" },
    admin_note: str,
    admin_name: str,
    created_at: { ...nnStr, resolve: (r) => r.createdAt.toISOString() },
  }),
});

module.exports = { DemoRequestType };

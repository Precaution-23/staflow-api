const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const { requestSignUp } = require("../../../helpers/signups");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description:
    "Starts creating a company: checks the form, then emails a link to finish (finishSignUp). Always answers true, whether or not the email has an account, so it never reveals who does; an email with an account is told so by email instead.",
  args: {
    company_name: { type: new GraphQLNonNull(GraphQLString) },
    first_name: { type: new GraphQLNonNull(GraphQLString) },
    last_name: { type: new GraphQLNonNull(GraphQLString) },
    email: { type: new GraphQLNonNull(GraphQLString) },
    password: { type: new GraphQLNonNull(GraphQLString) },
    brand_color: { type: GraphQLString, description: "#RRGGBB; darkened if white text isn't readable on it" },
    plan: { type: GraphQLString, description: "starter (the default), growth or complete: the plan after the free trial" },
  },
  resolve: (_, args, context) => requestSignUp(args, { ip: context.ip }),
};

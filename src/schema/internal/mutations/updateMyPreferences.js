const { GraphQLNonNull, GraphQLString } = require("graphql");
const { UserType } = require("../../types/people");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "Your own settings: theme is light, dark, system, or null for the company's default",
  args: { theme: { type: GraphQLString } },
  async resolve(_, args, context) {
    const { user } = await context();
    if (args.theme !== undefined) {
      if (args.theme !== null && !["light", "dark", "system"].includes(args.theme)) {
        throw new Error("Choose light, dark or system");
      }
      await user.update({ theme: args.theme });
    }
    return user;
  },
};

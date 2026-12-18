const { GraphQLNonNull } = require("graphql");
const { UserType } = require("../../types/people");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "The signed-in user",
  async resolve(_, __, context) {
    const { user } = await context({ whileEnded: true });
    return user;
  },
};

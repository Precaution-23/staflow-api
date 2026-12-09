const { GraphQLNonNull, GraphQLInt } = require("graphql");
const { waitingToBeRead } = require("../../../helpers/documents");

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description: "How many must-read documents you haven't confirmed (the sidebar badge)",
  async resolve(_, __, context) {
    return (await waitingToBeRead(await context())).length;
  },
};

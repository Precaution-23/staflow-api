const g = require("graphql");
const attachments = require("../../../helpers/performanceAttachments");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Removes one of your review's files, while the review is open",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    return attachments.remove(await context(), id);
  },
};

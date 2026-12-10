const g = require("graphql");

const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLInt),
  description: "Marks every announcement in your feed read. Returns how many were unread.",
  args: {  },
  async resolve(_, args, context) {
    return announcements.markAllRead(await context());
  },
};

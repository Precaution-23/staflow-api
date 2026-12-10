const g = require("graphql");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLInt),
  description: "How many published announcements you haven't read",
  async resolve(_, __, context) {
    return announcements.unreadCount(await context());
  },
};

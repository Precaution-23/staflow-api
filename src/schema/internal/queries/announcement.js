const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(T.AnnouncementType),
  description: "One announcement you can see",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    return announcements.find(await context(), id);
  },
};

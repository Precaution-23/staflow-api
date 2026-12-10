const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(T.AnnouncementType),
  description: "Marks an announcement read by you",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    return announcements.markRead(await context(), args.id);
  },
};

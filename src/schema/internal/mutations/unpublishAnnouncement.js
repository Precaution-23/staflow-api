const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(T.AnnouncementType),
  description: "Takes an announcement back to a draft, out of everyone's feed. Needs announcements.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    return announcements.unpublish(await context(), args.id);
  },
};

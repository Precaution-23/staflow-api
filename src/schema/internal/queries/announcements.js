const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(T.AnnouncementPageType),
  description: "Announcements. scope feed (the default): the published ones you can see, pinned first. scope manage: every one, drafts first (announcements.manage).",
  args: {
    scope: { type: g.GraphQLString, defaultValue: "feed" },
    search: { type: g.GraphQLString },
    category: { type: g.GraphQLString },
    limit: { type: g.GraphQLInt, defaultValue: 20 },
    offset: { type: g.GraphQLInt, defaultValue: 0 },
  },
  async resolve(_, args, context) {
    return announcements.list(await context(), args);
  },
};

const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(T.AnnouncementType),
  description: "Publishes a draft to its audience, emailing them if send_email is on. Needs announcements.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    return announcements.publish(await context(), args.id);
  },
};

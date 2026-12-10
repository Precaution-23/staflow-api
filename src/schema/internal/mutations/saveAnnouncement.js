const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(T.AnnouncementType),
  description: "Writes a new announcement (a draft; no id) or changes one. Needs announcements.manage.",
  args: { id: { type: g.GraphQLID }, input: { type: new g.GraphQLNonNull(T.AnnouncementInput) } },
  async resolve(_, args, context) {
    return announcements.save(await context(), args.id, args.input);
  },
};

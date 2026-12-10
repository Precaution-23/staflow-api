const g = require("graphql");
const T = require("../../types/announcements");
const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.AnnouncementReaderType))),
  description: "Everyone an announcement reaches, and when each read it (announcements.manage)",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need("announcements.manage", "see who read announcements");
    return announcements.readers(await announcements.find(ctx, id));
  },
};

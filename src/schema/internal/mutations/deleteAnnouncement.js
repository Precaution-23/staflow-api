const g = require("graphql");

const announcements = require("../../../helpers/announcements");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Deletes an announcement. Needs announcements.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    return announcements.remove(await context(), args.id);
  },
};

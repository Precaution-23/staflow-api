const g = require("graphql");

const surveys = require("../../../helpers/surveys");

module.exports = {
  type: new g.GraphQLNonNull(g.GraphQLBoolean),
  description: "Deletes a survey and its answers. Needs surveys.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) } },
  async resolve(_, args, context) {
    return surveys.remove(await context(), args.id);
  },
};

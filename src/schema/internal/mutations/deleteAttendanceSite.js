const { GraphQLNonNull, GraphQLID, GraphQLBoolean } = require("graphql");
const { deleteSite } = require("../../../helpers/attendance");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Deletes an office; past clock-ins keep their place but lose the office's name (attendance.settings)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    (await context()).need("attendance.settings", "change the offices");
    return deleteSite(id);
  },
};

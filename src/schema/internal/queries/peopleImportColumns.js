const { GraphQLNonNull, GraphQLList } = require("graphql");
const { PeopleImportColumnType, COLUMNS } = require("../../types/peopleImport");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PeopleImportColumnType))),
  description: "The columns the staff import reads, in the template's order",
  async resolve(_, __, context) {
    const ctx = await context();
    ctx.need("people.invite", "add people");
    return COLUMNS;
  },
};

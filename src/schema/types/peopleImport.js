const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLID, GraphQLList } = require("graphql");
const { COLUMNS } = require("../../helpers/peopleImport");

const nn = (t) => new GraphQLNonNull(t);
const list = (t) => nn(new GraphQLList(nn(t)));

const PeopleImportColumnType = new GraphQLObjectType({
  name: "PeopleImportColumn",
  description: "A column the staff import reads",
  fields: {
    key: { type: nn(GraphQLString) },
    label: { type: nn(GraphQLString), description: "The heading in StaFlow's template" },
    group: { type: nn(GraphQLString), description: "basics, personal or salary" },
    required: { type: nn(GraphQLBoolean), resolve: (c) => !!c.required },
    help: { type: GraphQLString },
    example: { type: GraphQLString },
    aliases: { type: list(GraphQLString), description: "Other headings that mean this column" },
  },
});

// One cell: a column's key and the text in it
const PeopleImportCellInput = new GraphQLInputObjectType({
  name: "PeopleImportCellInput",
  fields: { key: { type: nn(GraphQLString) }, value: { type: GraphQLString } },
});
const PeopleImportRowInput = new GraphQLInputObjectType({
  name: "PeopleImportRowInput",
  fields: {
    row: { type: nn(GraphQLInt), description: "The row's number in the sheet, for messages" },
    cells: { type: list(PeopleImportCellInput) },
  },
});

const PeopleImportProblemType = new GraphQLObjectType({
  name: "PeopleImportProblem",
  fields: { field: { type: nn(GraphQLString) }, message: { type: nn(GraphQLString) } },
});
const PeopleImportRowType = new GraphQLObjectType({
  name: "PeopleImportRow",
  fields: {
    row: { type: nn(GraphQLInt) },
    status: { type: nn(GraphQLString), description: "new, existing (skipped) or error" },
    name: { type: GraphQLString },
    email: { type: GraphQLString },
    errors: { type: list(PeopleImportProblemType) },
    notes: { type: list(GraphQLString) },
    user_id: { type: GraphQLID, description: "Once added" },
  },
});
const PeopleImportResultType = new GraphQLObjectType({
  name: "PeopleImportResult",
  fields: {
    rows: { type: list(PeopleImportRowType) },
    new_count: { type: nn(GraphQLInt) },
    existing_count: { type: nn(GraphQLInt) },
    error_count: { type: nn(GraphQLInt) },
    added: { type: nn(GraphQLInt) },
    departments_added: { type: nn(GraphQLInt) },
    links_sent: { type: nn(GraphQLInt) },
  },
});

module.exports = { PeopleImportColumnType, PeopleImportRowInput, PeopleImportResultType, COLUMNS };

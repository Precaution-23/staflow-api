const { GraphQLNonNull, GraphQLList, GraphQLBoolean } = require("graphql");
const { PeopleImportRowInput, PeopleImportResultType } = require("../../types/peopleImport");
const { importPeople } = require("../../../helpers/peopleImport");

module.exports = {
  type: new GraphQLNonNull(PeopleImportResultType),
  description:
    "Adds staff from a spreadsheet. dry_run (the default) only checks the rows, for the preview. New people start active without a sign-in; send_links emails those with an email a sign-in link. People already here are skipped.",
  args: {
    rows: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PeopleImportRowInput))) },
    dry_run: { type: GraphQLBoolean, defaultValue: true },
    send_links: { type: GraphQLBoolean, defaultValue: false },
  },
  async resolve(_, { rows, dry_run, send_links }, context) {
    const ctx = await context();
    const input = rows.map((r) => ({ row: r.row, values: Object.fromEntries(r.cells.map((c) => [c.key, c.value])) }));
    return importPeople(ctx, input, { dryRun: dry_run !== false, sendLinks: !!send_links });
  },
};

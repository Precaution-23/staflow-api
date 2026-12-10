const g = require("graphql");
const T = require("../../types/reports");
const reports = require("../../../helpers/reports");

module.exports = {
  type: new g.GraphQLNonNull(T.ReportType),
  description: "Runs a report. from/to (YYYY-MM-DD) default to 1 January and today; department_id includes its sub-departments. Needs reports.view, and pay.manage or performance.manage for those reports.",
  args: {
    key: { type: new g.GraphQLNonNull(g.GraphQLString) },
    from: { type: g.GraphQLString },
    to: { type: g.GraphQLString },
    department_id: { type: g.GraphQLID },
  },
  async resolve(_, args, context) {
    return reports.run(await context(), args);
  },
};

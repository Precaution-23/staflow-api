const g = require("graphql");
const T = require("../../types/reports");
const reports = require("../../../helpers/reports");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.ReportOverviewType))),
  description: "Every report you can run, with its headline numbers and first chart, for the same dates and department",
  args: { from: { type: g.GraphQLString }, to: { type: g.GraphQLString }, department_id: { type: g.GraphQLID } },
  async resolve(_, args, context) {
    return reports.overview(await context(), args);
  },
};

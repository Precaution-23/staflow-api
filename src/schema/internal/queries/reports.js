const g = require("graphql");
const T = require("../../types/reports");
const reports = require("../../../helpers/reports");

module.exports = {
  type: new g.GraphQLNonNull(new g.GraphQLList(new g.GraphQLNonNull(T.ReportInfoType))),
  description: "The reports you can run (none without reports.view)",
  async resolve(_, __, context) {
    return reports.available(await context());
  },
};

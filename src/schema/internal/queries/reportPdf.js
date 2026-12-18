const g = require("graphql");
const { FileDownloadType } = require("../../types/payroll");
const { reportPdf } = require("../../../helpers/reportPdf");

module.exports = {
  type: new g.GraphQLNonNull(FileDownloadType),
  description: "A report as a PDF in the company's colours: the numbers and charts, then the table. Same filters and permissions as report",
  args: {
    key: { type: new g.GraphQLNonNull(g.GraphQLString) },
    from: { type: g.GraphQLString },
    to: { type: g.GraphQLString },
    department_id: { type: g.GraphQLID },
  },
  async resolve(_, args, context) {
    return reportPdf(await context(), args);
  },
};

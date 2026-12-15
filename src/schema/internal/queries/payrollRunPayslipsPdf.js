const { GraphQLNonNull, GraphQLID } = require("graphql");
const { FileDownloadType } = require("../../types/payroll");
const payslips = require("../../../helpers/payslips");

module.exports = {
  type: new GraphQLNonNull(FileDownloadType),
  description: "Everyone's payslips in an approved run, one a page (payroll.manage, or its second approver)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return payslips.runPdf(await context(), id);
  },
};

const { GraphQLNonNull, GraphQLID } = require("graphql");
const { FileDownloadType } = require("../../types/payroll");
const payslips = require("../../../helpers/payslips");

module.exports = {
  type: new GraphQLNonNull(FileDownloadType),
  description: "A payslip as a PDF (who can see it: payslip)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return payslips.linePdf(await context(), id);
  },
};

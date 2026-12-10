const { GraphQLNonNull, GraphQLID } = require("graphql");
const { models } = require("../../../../database/models");
const { JobApplicationType } = require("../../types/hiring");
const { assertCanViewApplication } = require("../../../helpers/hiringAccess");

module.exports = {
  type: JobApplicationType,
  description: "One application: HR, or the job's interview panel (shortlisted, interviewing, offered)",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    const application = await models.JobApplication.findByPk(args.id);
    if (!application) throw new Error("Job application not found");
    await assertCanViewApplication(context, application);
    return application;
  },
};

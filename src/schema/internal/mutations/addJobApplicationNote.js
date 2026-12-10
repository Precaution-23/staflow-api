const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.JobApplicationNoteType,
  description: "Add an internal note to an application. HR and the job's interview panel can add notes. Applicants never see notes",
  args: { job_application_id: { type: new GraphQLNonNull(GraphQLID) }, body: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, args, context) {
    const body = `${args.body}`.trim();
    if (!body) throw new Error("Note cannot be empty");
    if (body.length > 5000) throw new Error("Note is too long");
    const application = await models.JobApplication.findByPk(args.job_application_id);
    if (!application) throw new Error("Job application not found");
    const { user } = await assertCanViewApplication(context, application);
    return models.JobApplicationNote.create({ job_application_id: application.id, author_id: user.id, body });
  },
};

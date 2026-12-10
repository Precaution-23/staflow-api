const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { buildOffer, storeLetter } = require("../../../helpers/jobOffer");
const { removeFiles } = require("../../../helpers/jobApplication");

const { JobApplication, JobApplicationOffer } = models;

module.exports = {
  type: T.JobApplicationType,
  description:
    "Draft an offer for an application. Nothing is sent and the stage doesn't change until the offer is sent. Only one offer can be in progress at a time. The offer letter (PDF or Word, up to 3 MB, base64) can be added now or later, but is needed before sending. Returns the application",
  args: {
    job_application_id: { type: new GraphQLNonNull(GraphQLID) },
    salary_amount: { type: new GraphQLNonNull(GraphQLFloat) },
    salary_currency: { type: GraphQLString, description: "Three-letter code. Defaults to the company's currency" },
    start_date: { type: new GraphQLNonNull(GraphQLString), description: "YYYY-MM-DD" },
    message: { type: GraphQLString, description: "Personal note included in the offer email" },
    letter_file_name: { type: GraphQLString },
    letter_file_type: { type: GraphQLString, description: "MIME type, e.g. application/pdf" },
    letter_data: { type: GraphQLString, description: "Base64 file contents. Send all three letter fields together" },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "create offers");
    const application = await JobApplication.findByPk(args.job_application_id);
    if (!application) throw new Error("Job application not found");
    const inProgress = await JobApplicationOffer.findOne({
      where: { job_application_id: application.id, status: [...JobApplicationOffer.OPEN_STATUSES, "accepted"] },
    });
    if (inProgress) {
      throw new Error(
        inProgress.status === "accepted" ? "This candidate has already accepted an offer" : "This application already has an offer in progress. Withdraw it first",
      );
    }
    const columns = buildOffer({}, args, ctx.company.currency || "GHS");
    const letter = await storeLetter(args, user.id);
    try {
      await JobApplicationOffer.create({ ...columns, letter_file_id: letter?.id ?? null, job_application_id: application.id, created_by: user.id });
    } catch (error) {
      await removeFiles([letter]);
      throw error;
    }
    return application;
  },
};

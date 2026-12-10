const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { buildOffer, storeLetter } = require("../../../helpers/jobOffer");
const { removeFiles } = require("../../../helpers/jobApplication");

const { File, JobApplication, JobApplicationOffer } = models;

module.exports = {
  type: T.JobApplicationType,
  description:
    "Change a draft offer. Send only what changes; a new letter replaces the old one. Offers that have been sent can't be edited: withdraw and draft a new one. Returns the application",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    salary_amount: { type: GraphQLFloat },
    salary_currency: { type: GraphQLString },
    start_date: { type: GraphQLString, description: "YYYY-MM-DD" },
    message: { type: GraphQLString },
    letter_file_name: { type: GraphQLString },
    letter_file_type: { type: GraphQLString },
    letter_data: { type: GraphQLString },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "change offers");
    const offer = await JobApplicationOffer.findByPk(args.id);
    if (!offer) throw new Error("Offer not found");
    if (offer.status !== "draft") throw new Error(`This offer is ${offer.status} and can't be edited`);
    const application = await JobApplication.findByPk(offer.job_application_id);
    const columns = buildOffer(offer, args, ctx.company.currency || "GHS");
    const letter = await storeLetter(args, user.id);
    const oldFileId = offer.letter_file_id;
    try {
      await offer.update({ ...columns, ...(letter ? { letter_file_id: letter.id } : {}) });
    } catch (error) {
      await removeFiles([letter]);
      throw error;
    }
    if (letter && oldFileId) await removeFiles([await File.findByPk(oldFileId)]);
    return application;
  },
};

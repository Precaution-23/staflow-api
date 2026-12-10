const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { readLetter, sendOfferEmail } = require("../../../helpers/jobOffer");
const { stageMoveError, changeStage } = require("../../../helpers/jobApplication");

const { JobApplication, JobApplicationOffer } = models;

module.exports = {
  type: T.JobApplicationType,
  description:
    "Send a draft offer. Needs an offer letter. Moves the application to offered (recorded in its history) and emails the candidate the terms with the letter attached, unless notify_applicant is false (the offer is then only marked as sent, for when it was shared another way). Returns the application",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, notify_applicant: { type: GraphQLBoolean, defaultValue: true } },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "send offers");
    const offer = await JobApplicationOffer.findByPk(args.id);
    if (!offer) throw new Error("Offer not found");
    if (offer.status !== "draft") throw new Error(`This offer is already ${offer.status}`);
    if (!offer.letter_file_id) throw new Error("Upload the offer letter before sending the offer");
    const application = await JobApplication.findByPk(offer.job_application_id);
    const moves = application.stage !== "offered";
    if (moves) {
      const moveError = stageMoveError(application.stage, "offered");
      if (moveError) throw new Error(`Can't send the offer. ${moveError}`);
    }
    const notify = args.notify_applicant !== false;
    const letter = notify ? await readLetter(offer) : null;
    await sequelize.transaction(async (transaction) => {
      if (moves) await changeStage(application, "offered", user.id, { transaction });
      await offer.update({ status: "sent", sent_at: new Date() }, { transaction });
    });
    if (notify) sendOfferEmail(ctx.company, application, await application.getJobVacancy(), offer, letter);
    return application;
  },
};

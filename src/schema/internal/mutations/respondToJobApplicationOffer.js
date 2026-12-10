const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const { stageMoveError, changeStage } = require("../../../helpers/jobApplication");

const STAGE_FOR = { accepted: "hired", declined: "withdrawn" };

module.exports = {
  type: T.JobApplicationType,
  description:
    "Record the candidate's answer to a sent offer (they reply by email). Accepted moves the application to hired, declined moves it to withdrawn; both are recorded in its history. Nobody is emailed. Returns the application",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, response: { type: new GraphQLNonNull(GraphQLString), description: "accepted | declined" } },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "record offer responses");
    const toStage = STAGE_FOR[args.response];
    if (!toStage) throw new Error("Response must be accepted or declined");
    const offer = await models.JobApplicationOffer.findByPk(args.id);
    if (!offer) throw new Error("Offer not found");
    if (offer.status !== "sent") throw new Error(offer.status === "draft" ? "Send the offer before recording a response" : `This offer is already ${offer.status}`);
    const application = await models.JobApplication.findByPk(offer.job_application_id);
    const moveError = stageMoveError(application.stage, toStage);
    if (moveError) throw new Error(moveError);
    await sequelize.transaction(async (transaction) => {
      await changeStage(application, toStage, user.id, { transaction });
      await offer.update({ status: args.response, responded_at: new Date() }, { transaction });
    });
    return application;
  },
};

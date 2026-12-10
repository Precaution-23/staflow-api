const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.JobApplicationType,
  description: "Withdraw a draft or sent offer so a new one can be drafted. The candidate isn't emailed and the application's stage is left as it is. Returns the application",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    await needHR(context, "withdraw offers");
    const offer = await models.JobApplicationOffer.findByPk(args.id);
    if (!offer) throw new Error("Offer not found");
    if (!models.JobApplicationOffer.OPEN_STATUSES.includes(offer.status)) throw new Error(`This offer is already ${offer.status}`);
    await offer.update({ status: "withdrawn" });
    return models.JobApplication.findByPk(offer.job_application_id);
  },
};

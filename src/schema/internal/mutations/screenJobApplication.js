const { GraphQLNonNull, GraphQLID } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const aiScreening = require("../../../helpers/aiScreening");

module.exports = {
  type: new GraphQLNonNull(T.JobApplicationScreeningType),
  description: "Checks the candidate's CV against the job with AI now (Re-check), and returns the result. Takes up to a minute. HR only",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "run AI screening");
    const application = await models.JobApplication.findByPk(args.id);
    if (!application) throw new Error("Job application not found");
    return aiScreening.screen(application, { requestedBy: user.id });
  },
};

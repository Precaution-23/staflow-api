const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");

module.exports = {
  type: GraphQLBoolean,
  description: "Discard your own draft evaluation. Submitted evaluations can't be deleted",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    const { user } = await who(context);
    const evaluation = await models.JobApplicationEvaluation.findByPk(args.id);
    if (!evaluation || Number(evaluation.evaluator_id) !== Number(user.id)) throw new Error("Evaluation not found");
    if (evaluation.status === "submitted") throw new Error("Submitted evaluations can't be deleted");
    await evaluation.destroy();
    return true;
  },
};

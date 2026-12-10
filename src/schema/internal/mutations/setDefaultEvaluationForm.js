const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList, GraphQLBoolean } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.EvaluationFormType,
  description: "Make a form the default: jobs that don't pick a form use it",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, args, context) {
    await needHR(context, "manage evaluation forms");
    const form = await models.EvaluationForm.findByPk(args.id);
    if (!form) throw new Error("Evaluation form not found");
    if (form.archived_at) throw new Error("Restore this form before making it the default");
    await sequelize.transaction(async (transaction) => {
      await models.EvaluationForm.update({ is_default: false }, { where: { is_default: true }, transaction });
      await form.update({ is_default: true }, { transaction });
    });
    return form;
  },
};

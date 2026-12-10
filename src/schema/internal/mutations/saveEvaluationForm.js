const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList, GraphQLBoolean } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { checkForm } = require("../../../helpers/evaluation");

const { EvaluationForm, EvaluationFormCriterion } = models;

module.exports = {
  type: T.EvaluationFormType,
  description:
    "Create an evaluation form, or replace an existing one's name, description and criteria (when id is given). Weights must add up to 100. Evaluations already started keep the criteria they began with",
  args: {
    id: { type: GraphQLID },
    name: { type: new GraphQLNonNull(GraphQLString) },
    description: { type: GraphQLString },
    criteria: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(T.EvaluationCriterionInput))) },
  },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "manage evaluation forms");
    const { name, description, criteria } = checkForm(args);
    let form = null;
    if (args.id) {
      form = await EvaluationForm.findByPk(args.id);
      if (!form) throw new Error("Evaluation form not found");
    }
    return sequelize.transaction(async (transaction) => {
      if (form) {
        await form.update({ name, description }, { transaction });
        await EvaluationFormCriterion.destroy({ where: { evaluation_form_id: form.id }, transaction });
      } else {
        const isFirst = !(await EvaluationForm.findOne({ where: { is_default: true }, transaction }));
        form = await EvaluationForm.create({ name, description, created_by: user.id, is_default: isFirst }, { transaction });
      }
      await EvaluationFormCriterion.bulkCreate(criteria.map((c) => ({ ...c, evaluation_form_id: form.id })), { transaction });
      return form;
    });
  },
};

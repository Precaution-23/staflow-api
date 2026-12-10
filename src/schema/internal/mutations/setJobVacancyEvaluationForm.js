const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.JobVacancyType,
  description: "Choose a job's interview evaluation form; null goes back to the default form. Works in any status. Evaluations already started keep their criteria",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, evaluation_form_id: { type: GraphQLID } },
  async resolve(_, args, context) {
    await needHR(context, "choose the evaluation form");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    if (args.evaluation_form_id) {
      const form = await models.EvaluationForm.findByPk(args.evaluation_form_id);
      if (!form || form.archived_at) throw new Error("Evaluation form not found");
    }
    return vacancy.update({ evaluation_form_id: args.evaluation_form_id || null });
  },
};

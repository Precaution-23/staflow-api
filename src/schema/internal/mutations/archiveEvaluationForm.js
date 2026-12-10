const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList, GraphQLBoolean } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: T.EvaluationFormType,
  description:
    "Archive a form so it can't be picked any more, or restore it (archived: false). The default form can't be archived. Jobs using an archived form fall back to the default",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, archived: { type: GraphQLBoolean, defaultValue: true } },
  async resolve(_, args, context) {
    await needHR(context, "manage evaluation forms");
    const form = await models.EvaluationForm.findByPk(args.id);
    if (!form) throw new Error("Evaluation form not found");
    if (args.archived !== false) {
      if (form.is_default) throw new Error("Make another form the default before archiving this one");
      await form.update({ archived_at: new Date() });
      await models.JobVacancy.update({ evaluation_form_id: null }, { where: { evaluation_form_id: form.id } });
    } else {
      await form.update({ archived_at: null });
    }
    return form;
  },
};

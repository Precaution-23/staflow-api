const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const v = require("../../../helpers/jobVacancy");
const { checkEvaluationForm } = require("../../../helpers/evaluation");

module.exports = {
  type: T.JobVacancyType,
  description: "Update a vacancy. Only the fields sent are changed",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, title: { type: GraphQLString }, ...T.VACANCY_ARGS },
  async resolve(_, args, context) {
    await needHR(context, "update job vacancies");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job vacancy not found");
    if (vacancy.status === "closed") throw new Error("Closed vacancies cannot be edited. Reopen it first");
    const errors = await v.validate(args, vacancy);
    if (errors.length) throw v.fail(errors);
    const params = v.pickParams(args);
    if (args.evaluation_form_id !== undefined) params.evaluation_form_id = await checkEvaluationForm(args.evaluation_form_id);
    if (args.panel_member_ids) params.panel_member_ids = await v.checkPanel(args.panel_member_ids);
    if (vacancy.status === "published") {
      const publishErrors = v.validateForPublish({ ...vacancy.get(), ...params });
      if (publishErrors.length) throw v.fail(publishErrors);
    }
    // A draft's link follows its title; once shared it stays put
    if (vacancy.status === "draft" && params.title && params.title !== vacancy.title) {
      params.slug = await v.generateSlug(params.title);
    }
    return vacancy.update(params);
  },
};

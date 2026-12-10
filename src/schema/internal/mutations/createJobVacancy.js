const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const v = require("../../../helpers/jobVacancy");
const { checkEvaluationForm } = require("../../../helpers/evaluation");

module.exports = {
  type: T.JobVacancyType,
  description: "Create a job vacancy. Saved as a draft unless publish is true",
  args: {
    title: { type: new GraphQLNonNull(GraphQLString) },
    ...T.VACANCY_ARGS,
    publish: { type: GraphQLBoolean, description: "Publish immediately instead of saving as a draft" },
  },
  async resolve(_, args, context) {
    const { ctx, user } = await needHR(context, "create job vacancies");
    const errors = await v.validate(args);
    if (errors.length) throw v.fail(errors);
    const params = v.pickParams(args);
    if (!params.salary_currency) params.salary_currency = ctx.company.currency || "GHS";
    if (args.evaluation_form_id !== undefined) params.evaluation_form_id = await checkEvaluationForm(args.evaluation_form_id);
    if (args.panel_member_ids) params.panel_member_ids = await v.checkPanel(args.panel_member_ids);
    if (args.publish === true) {
      const publishErrors = v.validateForPublish(params);
      if (publishErrors.length) throw v.fail(publishErrors);
    }
    return models.JobVacancy.create({
      ...params,
      slug: await v.generateSlug(params.title),
      created_by: user.id,
      status: args.publish === true ? "published" : "draft",
      published_at: args.publish === true ? new Date() : null,
    });
  },
};

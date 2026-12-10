const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { checkQuestions } = require("../../../helpers/jobQuestions");

const { JobVacancy, JobVacancyQuestion } = models;

module.exports = {
  type: T.JobVacancyType,
  description:
    "Set a job's extra application questions, in order (replaces the list). Saved questions keep their id. Works in any status. Once people have applied: rewording and new optional questions are fine, but new or newly required questions and type changes are refused. Removed questions that have answers are archived so the answers stay",
  args: {
    job_vacancy_id: { type: new GraphQLNonNull(GraphQLID) },
    questions: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(T.JobVacancyQuestionInput))) },
  },
  async resolve(_, args, context) {
    await needHR(context, "change application questions");
    const vacancy = await JobVacancy.findByPk(args.job_vacancy_id);
    if (!vacancy) throw new Error("Job vacancy not found");
    const current = await JobVacancyQuestion.findAll({ where: { job_vacancy_id: vacancy.id, archived_at: null } });
    const hasApplications = (await vacancy.countJobApplications()) > 0;
    const questions = checkQuestions(args.questions, current, hasApplications);
    await sequelize.transaction(async (transaction) => {
      const keep = questions.filter((q) => q.id).map((q) => q.id);
      for (const q of current.filter((c) => !keep.includes(c.id))) {
        if (await q.countAnswers({ transaction })) await q.update({ archived_at: new Date() }, { transaction });
        else await q.destroy({ transaction });
      }
      for (const q of questions) {
        const { id, ...columns } = q;
        if (id) await JobVacancyQuestion.update(columns, { where: { id, job_vacancy_id: vacancy.id }, transaction });
        else await JobVacancyQuestion.create({ ...columns, job_vacancy_id: vacancy.id }, { transaction });
      }
    });
    return vacancy;
  },
};

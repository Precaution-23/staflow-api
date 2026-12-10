const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLFloat, GraphQLBoolean, GraphQLList } = require("graphql");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR, assertCanViewApplication, who } = require("../../../helpers/hiringAccess");
const e = require("../../../helpers/evaluation");

const { JobVacancy, JobApplication, JobApplicationInterview, JobApplicationEvaluation } = models;
const isBlank = (v) => v === undefined || v === null || `${v}`.trim() === "";

module.exports = {
  type: T.JobApplicationEvaluationType,
  description:
    "Save the signed-in user's evaluation for an interview: scores (1–5 per criterion), comments and a written recommendation. HR and the job's interview panel can evaluate. Saves a draft unless submit is true; submitting needs every score and a recommendation, works out the weighted score, and can't be undone",
  args: {
    interview_id: { type: new GraphQLNonNull(GraphQLID) },
    scores: { type: new GraphQLList(new GraphQLNonNull(T.EvaluationScoreInput)) },
    comments: { type: GraphQLString },
    recommendation: { type: GraphQLString, description: `The evaluator's recommendation in their own words, up to ${e.MAX_RECOMMENDATION_LENGTH} characters` },
    submit: { type: GraphQLBoolean, defaultValue: false },
  },
  async resolve(_, args, context) {
    const interview = await JobApplicationInterview.findByPk(args.interview_id);
    if (!interview) throw new Error("Interview not found");
    if (interview.status === "cancelled") throw new Error("This interview was cancelled, so it can't be evaluated");
    const application = await JobApplication.findByPk(interview.job_application_id);
    const { user } = await assertCanViewApplication(context, application);
    let evaluation = await JobApplicationEvaluation.findOne({ where: { job_application_interview_id: interview.id, evaluator_id: user.id } });
    if (evaluation?.status === "submitted") throw new Error("You've already submitted your evaluation for this interview");
    if (!evaluation) {
      const form = await e.formForVacancy(await JobVacancy.findByPk(application.job_vacancy_id));
      if (!form) throw new Error("HR hasn't set up an evaluation form yet");
      evaluation = JobApplicationEvaluation.build({
        job_application_id: application.id,
        job_application_interview_id: interview.id,
        evaluator_id: user.id,
        evaluation_form_id: form.id,
        form_name: form.name,
        criteria: await e.snapshotCriteria(form),
        status: "draft",
      });
    }
    const changes = { criteria: e.applyScores(evaluation.criteria, args.scores || []) };
    if (args.comments !== undefined) changes.comments = isBlank(args.comments) ? null : `${args.comments}`.trim();
    if (args.recommendation !== undefined) {
      const text = isBlank(args.recommendation) ? null : `${args.recommendation}`.trim();
      if (text && text.length > e.MAX_RECOMMENDATION_LENGTH) throw new Error(`Keep the recommendation under ${e.MAX_RECOMMENDATION_LENGTH} characters`);
      changes.recommendation = text;
    }
    if (args.submit) {
      const score = e.weightedScore(changes.criteria);
      if (score === null) throw new Error("Score every criterion before submitting");
      const recommendation = changes.recommendation !== undefined ? changes.recommendation : evaluation.recommendation;
      if (!recommendation) throw new Error("Write a recommendation before submitting");
      Object.assign(changes, { status: "submitted", score, submitted_at: new Date() });
    }
    evaluation.set(changes);
    await evaluation.save();
    return evaluation;
  },
};

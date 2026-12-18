const { GraphQLNonNull, GraphQLID, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { UniqueConstraintError } = require("sequelize");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const RequestError = require("../../../utils/RequestError");
const { needHR } = require("../../../helpers/hiringAccess");
const a = require("../../../helpers/jobApplication");
const { afterApply } = require("../../../helpers/aiScreening");
const { activeQuestions, checkAnswers } = require("../../../helpers/jobQuestions");

const { JobVacancy, JobApplication, JobApplicationAnswer } = models;
const DUPLICATE = "This email has already applied for this vacancy";
const MANUAL_SOURCES = JobApplication.SOURCES.filter((s) => !["careers_form", "other_job"].includes(s));

module.exports = {
  type: T.JobApplicationType,
  description: "HR adds a candidate who applied another way (a referral, by email…)",
  args: {
    job_vacancy_id: { type: new GraphQLNonNull(GraphQLID) },
    first_name: { type: new GraphQLNonNull(GraphQLString) },
    last_name: { type: new GraphQLNonNull(GraphQLString) },
    email: { type: new GraphQLNonNull(GraphQLString) },
    phone: { type: new GraphQLNonNull(GraphQLString) },
    linkedin_url: { type: GraphQLString },
    portfolio_url: { type: GraphQLString },
    source: { type: new GraphQLNonNull(GraphQLString), description: MANUAL_SOURCES.join(" | ") },
    stage: { type: GraphQLString, description: `${JobApplication.STAGES.join(" | ")}. Defaults to submitted` },
    cv_file_name: { type: new GraphQLNonNull(GraphQLString) },
    cv_file_type: { type: new GraphQLNonNull(GraphQLString), description: "MIME type, e.g. application/pdf" },
    cv_data: { type: new GraphQLNonNull(GraphQLString), description: "Base64 file contents" },
    open_to_other_roles: { type: GraphQLBoolean, description: "The candidate agreed to be considered for other suitable roles" },
    answers: { type: new GraphQLList(new GraphQLNonNull(T.JobApplicationAnswerInput)), description: "Answers to the job's extra questions" },
    cover_letter_file_name: { type: GraphQLString },
    cover_letter_file_type: { type: GraphQLString },
    cover_letter_data: { type: GraphQLString, description: "Base64 file contents. Optional, but send all three cover letter fields together" },
  },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "add candidates");
    if (!MANUAL_SOURCES.includes(args.source)) throw new Error(`Source must be one of: ${MANUAL_SOURCES.join(", ")}`);
    const stage = args.stage || "submitted";
    if (!JobApplication.STAGES.includes(stage)) throw new Error(`Stage must be one of: ${JobApplication.STAGES.join(", ")}`);
    const vacancy = await JobVacancy.findByPk(args.job_vacancy_id);
    if (!vacancy) throw new Error("Job vacancy not found");
    const errors = a.validateApplication(args);
    if (errors.length) throw new RequestError(errors);
    const answers = checkAnswers(await activeQuestions(vacancy.id), args.answers, { enforceRequired: false });
    const params = a.applicantParams(args);
    if (await JobApplication.findOne({ where: { job_vacancy_id: vacancy.id, email: params.email } })) throw new Error(DUPLICATE);

    const { columns, files } = await a.storeApplicationFiles(args, user.id);
    try {
      const now = new Date();
      const created = await sequelize.transaction(async (transaction) => {
        const application = await JobApplication.create(
          {
            ...params,
            ...columns,
            job_vacancy_id: vacancy.id,
            source: args.source,
            open_to_other_roles: args.open_to_other_roles === true,
            stage,
            stage_changed_at: stage === "submitted" ? null : now,
            stage_changed_by: stage === "submitted" ? null : user.id,
          },
          { transaction },
        );
        await a.firstHistory(application, stage, user.id, transaction);
        if (answers.length) await JobApplicationAnswer.bulkCreate(answers.map((x) => ({ ...x, job_application_id: application.id })), { transaction });
        return application;
      });
      afterApply(created);
      return created;
    } catch (error) {
      await a.removeFiles(files);
      if (error instanceof UniqueConstraintError) throw new Error(DUPLICATE);
      throw error;
    }
  },
};
